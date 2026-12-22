// Typed API helpers for the Bendahara v3 mode pages (couple + business spaces).
import { ApiError } from '$lib/api/client';
import {
  currentOfflineCtx, findListItem, offlineGet, offlineMutate, onlineOnly, optimisticApprovalReject,
  optimisticApprovalRemove, optimisticInfoItem, optimisticInviteRevoke, optimisticJournalItem,
  optimisticMemberRemove, optimisticMemberRole, optimisticPriveAccount, optimisticPriveTransfer,
  optimisticReviewAppreciated, optimisticReviewSeen, optimisticScheduleItem, optimisticSimulationItem,
  optimisticSpaceUpdate, removeListItem, tempIdFor, upsertListItem,
} from '$lib/features/v3-offline';

export type SpaceMode = 'personal' | 'couple' | 'business';

export interface Space {
  id: string;
  name: string;
  mode: SpaceMode;
  role?: string;
  public_role?: string;
  base_currency?: string;
  logo?: string;
  owner_user_id?: string | null;
  is_owner?: boolean;
  member_count?: number;
  org_pin_enabled?: boolean;
  review_threshold?: number;
  approval_required?: boolean;
  approval_threshold?: number;
  profile?: Record<string, string>;
}

export interface SpaceMember {
  id: string;
  display_name: string;
  colour?: string;
  role: string;
  internal_role?: string;
  is_self: boolean;
  is_owner: boolean;
  email?: string | null;
  joined_at?: string;
}

export interface SpaceInvite {
  id: string;
  code: string;
  role: string;
  created_at?: string;
  expires_at: string;
  used_by?: string | null;
  used_at?: string | null;
  revoked_at?: string | null;
}

export interface SpaceDetail {
  space: Space;
  members: SpaceMember[];
  invites?: SpaceInvite[];
}

export interface ScheduleItem {
  id: string;
  title: string;
  date: string;
  start_time: string | null;
  end_time: string | null;
  member_id: string | null;
  member_name?: string | null;
  estimated_amount: number;
  note: string;
}

export interface ScheduleInput {
  title: string;
  date: string;
  start_time: string | null;
  end_time: string | null;
  member_id: string | null;
  estimated_amount: number;
  note: string;
}

export type Visibility = 'shared' | 'private';

export interface JournalItem {
  id: string;
  title: string;
  body: string;
  visibility: Visibility;
  author_member_id: string;
  author_name?: string | null;
  prompt_key?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface JournalInput {
  title: string;
  body: string;
  visibility: Visibility;
  prompt_key?: string | null;
}

export interface InfoItem {
  id: string;
  title: string;
  category: string;
  content: string;
  contact: string;
  visibility: Visibility;
  owner_member_id: string;
  owner_name?: string | null;
  updated_at: string;
}

export interface InfoInput {
  title: string;
  category: string;
  content: string;
  contact: string;
  visibility: Visibility;
}

export interface SimulationItem {
  id: string;
  title: string;
  months: number;
  option_a_label: string;
  option_a_upfront: number;
  option_a_monthly: number;
  option_b_label: string;
  option_b_upfront: number;
  option_b_monthly: number;
  option_a_total?: number;
  option_b_total?: number;
  cheaper?: 'a' | 'b' | 'tie';
  saving?: number;
}

export type SimulationInput = Omit<SimulationItem, 'id' | 'option_a_total' | 'option_b_total' | 'cheaper' | 'saving'>;

export interface ReviewItem {
  id: string;
  date: string;
  amount: number;
  base_amount?: number;
  note?: string;
  member_id?: string;
  member_name?: string | null;
  category_name?: string | null;
  account_name?: string | null;
  kind?: string;
  seen?: boolean;
  appreciated?: boolean;
  created_at?: string;
}

export interface ReviewResponse {
  threshold: number;
  items: ReviewItem[];
}

export interface ApprovalItem {
  id: string;
  date: string;
  amount: number;
  base_amount?: number;
  note?: string;
  member_id?: string;
  member_name?: string | null;
  category_name?: string | null;
  account_name?: string | null;
  kind?: string;
  approval_status?: 'approved' | 'pending' | 'rejected';
  rejection_reason?: string | null;
  approved_at?: string | null;
  created_at?: string;
}

export interface PriveAccount {
  id: string;
  name: string;
  kind: string;
  currency: string;
}

export interface PriveHistoryItem {
  id: string;
  kind: string;
  date: string;
  amount: number;
  category_id?: string;
  category_name?: string;
  note?: string;
  created_at?: string;
}

export interface PriveResponse {
  enabled: boolean;
  account_id: string | null;
  account: PriveAccount | null;
  personal_accounts: PriveAccount[];
  history: PriveHistoryItem[];
}

export interface PriveTransferInput {
  direction: 'deposit' | 'withdraw';
  account_id: string;
  amount: number;
  note?: string;
  date?: string;
}

export interface PnlCategory {
  category_id?: string | null;
  name: string;
  kind: 'income' | 'expense' | string;
  amount: number;
  budget_group?: string | null;
}

export interface PnlResponse {
  from: string;
  to: string;
  income: number;
  expense: number;
  net: number;
  categories: PnlCategory[];
  tx_count: number;
}

export interface InviteCreated {
  id?: string;
  code: string;
  role: string;
  expires_at: string;
}

const enc = (id: string) => encodeURIComponent(id);

function itemsOf<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === 'object') {
    const o = res as Record<string, unknown>;
    for (const k of ['items', 'assets', 'investments', 'data', 'rows']) {
      if (Array.isArray(o[k])) return o[k] as T[];
    }
  }
  return [];
}

// ---------------------------------------------------------------- spaces

export function getSpace(id: string): Promise<SpaceDetail> {
  return offlineGet<SpaceDetail>('/spaces/' + enc(id));
}

export function createSpace(mode: 'couple' | 'business', name: string): Promise<{ space: Space }> {
  return onlineOnly<{ space: Space }>('/spaces', { method: 'POST', body: { mode, name } }, 'Sambungkan perangkat ke internet untuk membuat ruang baru.');
}

export function joinSpace(code: string): Promise<{ space: Space; already_member?: boolean }> {
  return onlineOnly<{ space: Space; already_member?: boolean }>('/spaces/join', { method: 'POST', body: { code } }, 'Sambungkan perangkat ke internet untuk bergabung ke ruang.');
}

export async function updateSpace(id: string, patch: Record<string, unknown>): Promise<{ space: Space }> {
  const path = '/spaces/' + enc(id);
  const res = await offlineMutate<{ space: Space }>({
    method: 'PATCH', path, body: patch, kind: 'space.update', refresh: [path],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as Record<string, unknown>;
      if (server) {
        const srv = server as { space: Space };
        const prev = await cache.get(path);
        if (prev !== null) await cache.set(path, optimisticSpaceUpdate(prev, id, srv.space ?? body));
        return srv;
      }
      const next = optimisticSpaceUpdate(await cache.get(path), id, body);
      await cache.set(path, next);
      return { space: next.space as Space };
    },
  });
  return res;
}

export function createInvite(spaceId: string, role?: string): Promise<InviteCreated> {
  return onlineOnly<InviteCreated>('/spaces/' + enc(spaceId) + '/invites', { method: 'POST', body: role ? { role } : {} }, 'Sambungkan perangkat ke internet untuk membuat kode undangan.');
}

export async function revokeInvite(spaceId: string, inviteId: string): Promise<{ ok: boolean }> {
  const spacePath = '/spaces/' + enc(spaceId);
  return offlineMutate<{ ok: boolean }>({
    method: 'DELETE', path: spacePath + '/invites/' + enc(inviteId), kind: 'invite.revoke', refresh: [spacePath],
    optimistic: async (cache, _p, server) => {
      const prev = await cache.get(spacePath);
      if (prev !== null) await cache.set(spacePath, optimisticInviteRevoke(prev, inviteId, server ? undefined : new Date().toISOString()));
      return { ok: true };
    },
  });
}

export async function updateMemberRole(spaceId: string, memberId: string, role: string): Promise<{ ok: boolean; member?: { id: string; role: string } }> {
  const spacePath = '/spaces/' + enc(spaceId);
  return offlineMutate<{ ok: boolean; member?: { id: string; role: string } }>({
    method: 'PATCH', path: spacePath + '/members/' + enc(memberId), body: { role }, kind: 'member.update', refresh: [spacePath],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as { role?: string };
      const nextRole = body.role ?? role;
      const prev = await cache.get(spacePath);
      if (server) {
        const srv = server as { ok: boolean; member?: { id: string; role: string } };
        if (prev !== null) await cache.set(spacePath, optimisticMemberRole(prev, memberId, srv.member?.role ?? nextRole));
        return srv;
      }
      if (prev !== null) await cache.set(spacePath, optimisticMemberRole(prev, memberId, nextRole));
      return { ok: true, member: { id: memberId, role: nextRole } };
    },
  });
}

export async function removeMember(spaceId: string, memberId: string): Promise<{ ok: boolean }> {
  const spacePath = '/spaces/' + enc(spaceId);
  return offlineMutate<{ ok: boolean }>({
    method: 'DELETE', path: spacePath + '/members/' + enc(memberId), kind: 'member.remove', refresh: [spacePath],
    optimistic: async (cache, _p, server) => {
      const prev = await cache.get(spacePath);
      if (prev !== null) await cache.set(spacePath, optimisticMemberRemove(prev, memberId));
      return server ? (server as { ok: boolean }) : { ok: true };
    },
  });
}

export function setOrgPin(spaceId: string, pin: string): Promise<{ ok: boolean; enabled: boolean }> {
  return onlineOnly<{ ok: boolean; enabled: boolean }>('/spaces/' + enc(spaceId) + '/pin', { method: 'PUT', body: { pin } }, 'Sambungkan perangkat ke internet untuk mengatur PIN organisasi.');
}

export function removeOrgPin(spaceId: string): Promise<{ ok: boolean; enabled: boolean }> {
  return onlineOnly<{ ok: boolean; enabled: boolean }>('/spaces/' + enc(spaceId) + '/pin', { method: 'DELETE' }, 'Sambungkan perangkat ke internet untuk menghapus PIN organisasi.');
}

export function unlockOrg(spaceId: string, pin: string): Promise<{ unlocked: boolean }> {
  return onlineOnly<{ unlocked: boolean }>('/spaces/' + enc(spaceId) + '/unlock', { method: 'POST', body: { pin } }, 'Sambungkan perangkat ke internet untuk membuka kunci ruang.');
}

// ---------------------------------------------------------------- couple

export async function getSchedule(): Promise<ScheduleItem[]> {
  return itemsOf<ScheduleItem>(await offlineGet<unknown>('/schedule'));
}
export async function createSchedule(input: ScheduleInput): Promise<ScheduleItem> {
  const tempId = tempIdFor('schedule');
  const res = await offlineMutate<{ ok: boolean; item: ScheduleItem }>({
    method: 'POST', path: '/schedule', body: input, kind: 'schedule.create', tempId, refresh: ['/schedule'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as ScheduleInput;
      if (server) {
        const srv = server as { ok: boolean; item: ScheduleItem };
        const prev = await cache.get('/schedule');
        if (prev !== null && srv.item) await cache.set('/schedule', upsertListItem(prev, srv.item));
        return srv;
      }
      const item = optimisticScheduleItem(tempId, body) as unknown as ScheduleItem;
      await cache.set('/schedule', upsertListItem(await cache.get('/schedule'), item));
      return { ok: true, item };
    },
  });
  return res.item;
}
export async function updateSchedule(id: string, input: Partial<ScheduleInput>): Promise<ScheduleItem> {
  const res = await offlineMutate<{ ok: boolean; item: ScheduleItem }>({
    method: 'PATCH', path: '/schedule/' + enc(id), body: input, kind: 'schedule.update', refresh: ['/schedule'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as Partial<ScheduleInput>;
      const prev = await cache.get('/schedule');
      if (server) {
        const srv = server as { ok: boolean; item: ScheduleItem };
        if (prev !== null && srv.item) await cache.set('/schedule', upsertListItem(prev, srv.item));
        return srv;
      }
      const item = optimisticScheduleItem(id, body as Record<string, unknown>, findListItem(prev, id)) as unknown as ScheduleItem;
      await cache.set('/schedule', upsertListItem(prev, item));
      return { ok: true, item };
    },
  });
  return res.item;
}
export function deleteSchedule(id: string): Promise<{ ok: boolean }> {
  return offlineMutate<{ ok: boolean }>({
    method: 'DELETE', path: '/schedule/' + enc(id), kind: 'schedule.delete', refresh: ['/schedule'],
    optimistic: async (cache, _p, server) => {
      const prev = await cache.get('/schedule');
      if (prev !== null) await cache.set('/schedule', removeListItem(prev, id));
      return server ? (server as { ok: boolean }) : { ok: true };
    },
  });
}

export async function getJournal(): Promise<JournalItem[]> {
  return itemsOf<JournalItem>(await offlineGet<unknown>('/journal'));
}
export async function createJournal(input: JournalInput): Promise<JournalItem> {
  const tempId = tempIdFor('journal');
  const res = await offlineMutate<{ ok: boolean; item: JournalItem }>({
    method: 'POST', path: '/journal', body: input, kind: 'journal.create', tempId, refresh: ['/journal'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as JournalInput;
      if (server) {
        const srv = server as { ok: boolean; item: JournalItem };
        const prev = await cache.get('/journal');
        if (prev !== null && srv.item) await cache.set('/journal', upsertListItem(prev, srv.item));
        return srv;
      }
      const item = optimisticJournalItem(tempId, body as unknown as Record<string, unknown>, { memberId: currentOfflineCtx()?.memberId ?? '' }) as unknown as JournalItem;
      await cache.set('/journal', upsertListItem(await cache.get('/journal'), item));
      return { ok: true, item };
    },
  });
  return res.item;
}
export async function updateJournal(id: string, input: Partial<JournalInput>): Promise<JournalItem> {
  const res = await offlineMutate<{ ok: boolean; item: JournalItem }>({
    method: 'PATCH', path: '/journal/' + enc(id), body: input, kind: 'journal.update', refresh: ['/journal'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as Record<string, unknown>;
      const prev = await cache.get('/journal');
      if (server) {
        const srv = server as { ok: boolean; item: JournalItem };
        if (prev !== null && srv.item) await cache.set('/journal', upsertListItem(prev, srv.item));
        return srv;
      }
      const item = optimisticJournalItem(id, body, { memberId: currentOfflineCtx()?.memberId ?? '', prev: findListItem(prev, id) }) as unknown as JournalItem;
      await cache.set('/journal', upsertListItem(prev, item));
      return { ok: true, item };
    },
  });
  return res.item;
}
export function deleteJournal(id: string): Promise<{ ok: boolean }> {
  return offlineMutate<{ ok: boolean }>({
    method: 'DELETE', path: '/journal/' + enc(id), kind: 'journal.delete', refresh: ['/journal'],
    optimistic: async (cache, _p, server) => {
      const prev = await cache.get('/journal');
      if (prev !== null) await cache.set('/journal', removeListItem(prev, id));
      return server ? (server as { ok: boolean }) : { ok: true };
    },
  });
}

export async function getInfoItems(): Promise<InfoItem[]> {
  return itemsOf<InfoItem>(await offlineGet<unknown>('/info'));
}
export async function createInfo(input: InfoInput): Promise<InfoItem> {
  const tempId = tempIdFor('info');
  const res = await offlineMutate<{ ok: boolean; item: InfoItem }>({
    method: 'POST', path: '/info', body: input, kind: 'info.create', tempId, refresh: ['/info'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as InfoInput;
      if (server) {
        const srv = server as { ok: boolean; item: InfoItem };
        const prev = await cache.get('/info');
        if (prev !== null && srv.item) await cache.set('/info', upsertListItem(prev, srv.item));
        return srv;
      }
      const item = optimisticInfoItem(tempId, body as unknown as Record<string, unknown>, { memberId: currentOfflineCtx()?.memberId ?? '' }) as unknown as InfoItem;
      await cache.set('/info', upsertListItem(await cache.get('/info'), item));
      return { ok: true, item };
    },
  });
  return res.item;
}
export async function updateInfo(id: string, input: Partial<InfoInput>): Promise<InfoItem> {
  const res = await offlineMutate<{ ok: boolean; item: InfoItem }>({
    method: 'PATCH', path: '/info/' + enc(id), body: input, kind: 'info.update', refresh: ['/info'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as Record<string, unknown>;
      const prev = await cache.get('/info');
      if (server) {
        const srv = server as { ok: boolean; item: InfoItem };
        if (prev !== null && srv.item) await cache.set('/info', upsertListItem(prev, srv.item));
        return srv;
      }
      const item = optimisticInfoItem(id, body, { memberId: currentOfflineCtx()?.memberId ?? '', prev: findListItem(prev, id) }) as unknown as InfoItem;
      await cache.set('/info', upsertListItem(prev, item));
      return { ok: true, item };
    },
  });
  return res.item;
}
export function deleteInfo(id: string): Promise<{ ok: boolean }> {
  return offlineMutate<{ ok: boolean }>({
    method: 'DELETE', path: '/info/' + enc(id), kind: 'info.delete', refresh: ['/info'],
    optimistic: async (cache, _p, server) => {
      const prev = await cache.get('/info');
      if (prev !== null) await cache.set('/info', removeListItem(prev, id));
      return server ? (server as { ok: boolean }) : { ok: true };
    },
  });
}

export async function getSimulations(): Promise<SimulationItem[]> {
  return itemsOf<SimulationItem>(await offlineGet<unknown>('/simulations'));
}
export async function createSimulation(input: SimulationInput): Promise<SimulationItem> {
  const tempId = tempIdFor('simulation');
  const res = await offlineMutate<{ ok: boolean; item: SimulationItem }>({
    method: 'POST', path: '/simulations', body: input, kind: 'simulation.create', tempId, refresh: ['/simulations'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as SimulationInput;
      if (server) {
        const srv = server as { ok: boolean; item: SimulationItem };
        const prev = await cache.get('/simulations');
        if (prev !== null && srv.item) await cache.set('/simulations', upsertListItem(prev, srv.item));
        return srv;
      }
      const item = optimisticSimulationItem(tempId, body as unknown as Record<string, unknown>) as unknown as SimulationItem;
      await cache.set('/simulations', upsertListItem(await cache.get('/simulations'), item));
      return { ok: true, item };
    },
  });
  return res.item;
}
export async function updateSimulation(id: string, input: Partial<SimulationInput>): Promise<SimulationItem> {
  const res = await offlineMutate<{ ok: boolean; item: SimulationItem }>({
    method: 'PATCH', path: '/simulations/' + enc(id), body: input, kind: 'simulation.update', refresh: ['/simulations'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as Record<string, unknown>;
      const prev = await cache.get('/simulations');
      if (server) {
        const srv = server as { ok: boolean; item: SimulationItem };
        if (prev !== null && srv.item) await cache.set('/simulations', upsertListItem(prev, srv.item));
        return srv;
      }
      const item = optimisticSimulationItem(id, body, findListItem(prev, id)) as unknown as SimulationItem;
      await cache.set('/simulations', upsertListItem(prev, item));
      return { ok: true, item };
    },
  });
  return res.item;
}
export function deleteSimulation(id: string): Promise<{ ok: boolean }> {
  return offlineMutate<{ ok: boolean }>({
    method: 'DELETE', path: '/simulations/' + enc(id), kind: 'simulation.delete', refresh: ['/simulations'],
    optimistic: async (cache, _p, server) => {
      const prev = await cache.get('/simulations');
      if (prev !== null) await cache.set('/simulations', removeListItem(prev, id));
      return server ? (server as { ok: boolean }) : { ok: true };
    },
  });
}

export async function getReview(): Promise<ReviewResponse> {
  const res = await offlineGet<ReviewResponse>('/review');
  return { threshold: Number(res.threshold ?? 0), items: Array.isArray(res.items) ? res.items : [] };
}
export function markSeen(id: string): Promise<{ ok: boolean }> {
  return offlineMutate<{ ok: boolean }>({
    method: 'POST', path: '/transactions/' + enc(id) + '/seen', body: {}, kind: 'review.seen', refresh: ['/review'],
    optimistic: async (cache, _p, server) => {
      const prev = await cache.get('/review');
      if (prev !== null) await cache.set('/review', optimisticReviewSeen(prev, id));
      return server ? (server as { ok: boolean }) : { ok: true };
    },
  });
}
export function appreciateTx(id: string): Promise<{ ok: boolean }> {
  return offlineMutate<{ ok: boolean }>({
    method: 'POST', path: '/transactions/' + enc(id) + '/appreciate', body: {}, kind: 'review.appreciate', refresh: ['/review'],
    optimistic: async (cache, _p, server) => {
      const prev = await cache.get('/review');
      if (prev !== null) await cache.set('/review', optimisticReviewAppreciated(prev, id));
      return server ? (server as { ok: boolean }) : { ok: true };
    },
  });
}

// ---------------------------------------------------------------- business

export async function getApprovals(): Promise<ApprovalItem[]> {
  return itemsOf<ApprovalItem>(await offlineGet<unknown>('/approvals'));
}
export function approveTx(id: string): Promise<{ ok: boolean }> {
  return offlineMutate<{ ok: boolean }>({
    method: 'POST', path: '/approvals/' + enc(id) + '/approve', body: {}, kind: 'approval.approve', refresh: ['/approvals', '/business/pnl'],
    optimistic: async (cache, _p, server) => {
      const prev = await cache.get('/approvals');
      if (prev !== null) await cache.set('/approvals', optimisticApprovalRemove(prev, id));
      return server ? (server as { ok: boolean }) : { ok: true };
    },
  });
}
export function rejectTx(id: string, reason: string): Promise<{ ok: boolean }> {
  return offlineMutate<{ ok: boolean }>({
    method: 'POST', path: '/approvals/' + enc(id) + '/reject', body: { reason }, kind: 'approval.reject', refresh: ['/approvals', '/business/pnl'],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as { reason?: string };
      const prev = await cache.get('/approvals');
      if (prev !== null) await cache.set('/approvals', optimisticApprovalReject(prev, id, body.reason ?? reason));
      return server ? (server as { ok: boolean }) : { ok: true };
    },
  });
}

export function getPrive(spaceId: string): Promise<PriveResponse> {
  return offlineGet<PriveResponse>('/spaces/' + enc(spaceId) + '/prive');
}
export async function setPriveAccount(spaceId: string, accountId: string | null): Promise<{ ok: boolean; account_id: string | null }> {
  const path = '/spaces/' + enc(spaceId) + '/prive';
  return offlineMutate<{ ok: boolean; account_id: string | null }>({
    method: 'PUT', path, body: { account_id: accountId }, kind: 'prive.link', refresh: [path],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as { account_id?: string | null };
      const targetId = server ? ((server as { account_id?: string | null }).account_id ?? body.account_id ?? null) : (body.account_id ?? accountId);
      const prev = await cache.get(path);
      if (prev !== null) await cache.set(path, optimisticPriveAccount(prev, targetId));
      return server ? { ok: true, account_id: targetId } : { ok: true, account_id: targetId };
    },
  });
}
export async function priveTransfer(spaceId: string, input: PriveTransferInput): Promise<{ ok?: boolean; direction: string; amount: number }> {
  const path = '/spaces/' + enc(spaceId) + '/prive';
  const localId = tempIdFor('prive');
  return offlineMutate<{ ok?: boolean; direction: string; amount: number }>({
    method: 'POST', path: path + '/transfer', body: input, kind: 'prive.transfer', refresh: [path],
    optimistic: async (cache, p, server) => {
      const body = (p.body ?? {}) as PriveTransferInput;
      const prev = await cache.get(path);
      if (prev !== null) {
        const txId = server ? ((server as { business_tx_id?: string }).business_tx_id ?? localId) : localId;
        await cache.set(path, optimisticPriveTransfer(prev, body as unknown as Record<string, unknown>, txId));
      }
      return server ? (server as { ok?: boolean; direction: string; amount: number }) : { ok: true, direction: body.direction, amount: body.amount };
    },
  });
}

export function getPnl(from: string, to: string): Promise<PnlResponse> {
  return offlineGet<PnlResponse>('/business/pnl?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to));
}

// ------------------------------------------------- assets / investments (keluarga)

export interface KeluargaExtras {
  fixed: number;
  investment: number;
  fixedAvailable: boolean;
  investmentAvailable: boolean;
}

function asNumber(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Normalise one fixed-asset row (server fields first, resilient to lighter payloads). */
export function fixedAssetValue(row: Record<string, unknown>): number {
  const shareRaw = row.ownership_share === null || row.ownership_share === undefined ? 100 : asNumber(row.ownership_share);
  const share = shareRaw > 0 && shareRaw <= 100 ? shareRaw : 100;
  if (row.family_value !== null && row.family_value !== undefined && row.family_value !== '') return Math.round(asNumber(row.family_value));
  if (row.value !== null && row.value !== undefined && row.value !== '') return Math.round((asNumber(row.value) * share) / 100);
  const base = row.current_value === null || row.current_value === undefined || row.current_value === ''
    ? asNumber(row.purchase_value)
    : asNumber(row.current_value);
  return Math.round((base * share) / 100);
}

/** Normalise one investment row (server market value first, then quantity x price). */
export function investmentValue(row: Record<string, unknown>): number {
  for (const k of ['market_value', 'current_value', 'value']) {
    if (row[k] !== null && row[k] !== undefined && row[k] !== '') return Math.round(asNumber(row[k]));
  }
  const qty = asNumber(row.quantity);
  const price = row.current_price === null || row.current_price === undefined || row.current_price === ''
    ? asNumber(row.avg_cost)
    : asNumber(row.current_price);
  return Math.round(qty * price);
}

function summaryTotal(res: unknown, keys: string[]): number | null {
  if (!res || typeof res !== 'object') return null;
  const s = (res as Record<string, unknown>).summary;
  if (!s || typeof s !== 'object') return null;
  const o = s as Record<string, unknown>;
  for (const k of keys) {
    if (o[k] !== null && o[k] !== undefined && o[k] !== '') return Math.round(asNumber(o[k]));
  }
  return null;
}

/** Fixed assets + investments totals for the family dashboard. Never throws. */
export async function fetchKeluargaExtras(): Promise<KeluargaExtras> {
  const [a, i] = await Promise.allSettled([offlineGet<unknown>('/assets'), offlineGet<unknown>('/investments')]);
  let fixed = 0;
  let investment = 0;
  let fixedAvailable = false;
  let investmentAvailable = false;
  if (a.status === 'fulfilled') {
    fixedAvailable = true;
    const total = summaryTotal(a.value, ['family_total', 'current_total']);
    if (total !== null) fixed = total;
    else for (const row of itemsOf<Record<string, unknown>>(a.value)) fixed += fixedAssetValue(row);
  }
  if (i.status === 'fulfilled') {
    investmentAvailable = true;
    const total = summaryTotal(i.value, ['market_value']);
    if (total !== null) investment = total;
    else for (const row of itemsOf<Record<string, unknown>>(i.value)) investment += investmentValue(row);
  }
  return { fixed, investment, fixedAvailable, investmentAvailable };
}

export function simTotals(item: Pick<SimulationItem, 'months' | 'option_a_upfront' | 'option_a_monthly' | 'option_b_upfront' | 'option_b_monthly'>): {
  aTotal: number;
  bTotal: number;
  cheaper: 'a' | 'b' | 'tie';
  saving: number;
} {
  const months = Math.max(0, Number(item.months) || 0);
  const aTotal = Number(item.option_a_upfront || 0) + Number(item.option_a_monthly || 0) * months;
  const bTotal = Number(item.option_b_upfront || 0) + Number(item.option_b_monthly || 0) * months;
  return { aTotal, bTotal, cheaper: aTotal < bTotal ? 'a' : bTotal < aTotal ? 'b' : 'tie', saving: Math.abs(aTotal - bTotal) };
}
