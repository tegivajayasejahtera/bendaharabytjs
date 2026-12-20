import { beforeEach, describe, expect, it } from 'vitest';
import { openBd, getDb } from '$lib/db/idb';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import {
  ONBOARDING_DONE_KEY, ONBOARDING_PATH, SETUP_BY_KEY,
  hasDoneOnboarding, isSecondMember, markSecondMemberOnboardingDone, onboardingHref,
  onboardingRedirect, onboardingSettingId, setupByMember, shouldStartSecondMemberOnboarding
} from '$lib/features/setup/onboarding';
import {
  AVATAR_KEY, avatarOp, avatarSettingId, defaultAccountRows, memberAvatar
} from '$lib/features/setup/shared';
import type { Member, Row, Setting } from '$lib/api/types';

let n = 0;
const col = { version: 1, created_at: '2026-12-10T00:00:00.000Z', created_by: 'm1', updated_at: '', updated_by: null, deleted_at: null };

const member = (id: string, name: string): Member =>
  ({ ...col, id, ledger_id: 'L1', username: name.toLowerCase(), display_name: name, colour: 'cat-3', role: 'member', sort: 0 }) as Member;

const setting = (id: string, key: string, value: unknown, memberId: string | null = null): Setting =>
  ({ ...col, id, ledger_id: 'L1', member_id: memberId, key, value }) as Setting;

function ledgerRow(done: boolean) {
  return { ...col, id: 'L1', name: 'Rumah Tangga', mode: 'couple', base_currency: 'IDR', setup_completed_at: done ? '2026-12-10T00:00:00.000Z' : null };
}

/** Seed the in-memory store like boot hydration would: one ledger, a setup_by row and optional member settings. */
function seed(opts: { setupDone?: boolean; setupBy?: string | null; settings?: Setting[] } = {}) {
  const { setupDone = true, setupBy = 'm1', settings = [] } = opts;
  const rows: Setting[] = [...settings];
  if (setupBy) rows.push(setting('L:' + SETUP_BY_KEY, SETUP_BY_KEY, setupBy));
  ledger.load({ ledgers: [ledgerRow(setupDone)] as unknown as Row[], settings: rows as unknown as Row[] });
  ledger.ready = true;
}

beforeEach(async () => {
  n++;
  await openBd('onboarding' + n, 'test');
  ledger.clear();
  session.me = {
    user: { username: 'budi', display_name: 'Budi' },
    member: { id: 'm2', role: 'member', display_name: 'Budi', colour: 'cat-2' },
    ledger: { id: 'L1', name: 'RT', mode: 'couple', base_currency: 'IDR', setup_completed_at: null, version: 1 },
    ledgers: [], server_time: '', today: '2026-12-10', app_version: 't', base_path: ''
  } as never;
});

describe('onboarding constants', () => {
  it('exposes the member-scoped setting id and review URL', () => {
    expect(ONBOARDING_DONE_KEY).toBe('onboarding_done');
    expect(ONBOARDING_PATH).toBe('/setup?sambutan=1&ulang=1');
    expect(onboardingSettingId('m2')).toBe('M:m2:onboarding_done');
    expect(onboardingHref('')).toBe('/setup?sambutan=1&ulang=1');
    expect(onboardingHref('/bendahara-v3')).toBe('/bendahara-v3/setup?sambutan=1&ulang=1');
    expect(onboardingHref('/bendahara-v3/')).toBe('/bendahara-v3/setup?sambutan=1&ulang=1');
  });
});

describe('shouldStartSecondMemberOnboarding', () => {
  it('is false before the store is hydrated or before setup completed', () => {
    ledger.load({ ledgers: [ledgerRow(false)] as unknown as Row[] });
    ledger.ready = true;
    seed({ setupDone: false });
    expect(shouldStartSecondMemberOnboarding('m2')).toBe(false);
    seed();
    ledger.ready = false;
    expect(shouldStartSecondMemberOnboarding('m2')).toBe(false);
  });

  it('is false for the member who ran the wizard and when setup_by is missing', () => {
    seed({ setupBy: 'm2' });
    expect(isSecondMember('m2')).toBe(false);
    expect(shouldStartSecondMemberOnboarding('m2')).toBe(false);
    seed({ setupBy: null });
    expect(setupByMember()).toBe('');
    expect(shouldStartSecondMemberOnboarding('m2')).toBe(false);
  });

  it('is true for a second member who has not reviewed the household yet', () => {
    seed({ setupBy: 'm1' });
    expect(isSecondMember('m2')).toBe(true);
    expect(hasDoneOnboarding('m2')).toBe(false);
    expect(shouldStartSecondMemberOnboarding('m2')).toBe(true);
    expect(onboardingRedirect('/bendahara-v3')).toBe('/bendahara-v3/setup?sambutan=1&ulang=1');
  });

  it('is false once the member setting is true, and never redirects that member again', () => {
    seed({ setupBy: 'm1', settings: [setting('M:m2:' + ONBOARDING_DONE_KEY, ONBOARDING_DONE_KEY, true, 'm2')] });
    expect(hasDoneOnboarding('m2')).toBe(true);
    expect(shouldStartSecondMemberOnboarding('m2')).toBe(false);
    expect(onboardingRedirect('/bendahara-v3')).toBeNull();
  });
});

describe('markSecondMemberOnboardingDone', () => {
  it('writes exactly one member-scoped settings row and stops the redirect', async () => {
    seed({ setupBy: 'm1' });
    expect(shouldStartSecondMemberOnboarding('m2')).toBe(true);

    await markSecondMemberOnboardingDone('m2');
    expect(hasDoneOnboarding('m2')).toBe(true);
    expect(shouldStartSecondMemberOnboarding('m2')).toBe(false);
    // the in-memory row is what the layout effect re-reads (no loop)
    expect(ledger.get('settings', 'M:m2:onboarding_done')?.value).toBe(true);
    // persisted row
    const db = await getDb();
    const row = await db.get('settings', 'M:m2:onboarding_done');
    expect(row).toMatchObject({ id: 'M:m2:onboarding_done', key: ONBOARDING_DONE_KEY, member_id: 'm2', value: true });

    // idempotent: a second call keeps the same id
    await markSecondMemberOnboardingDone('m2');
    const all = (await db.getAll('settings')) as Setting[];
    expect(all.filter((r) => r.id === 'M:m2:onboarding_done')).toHaveLength(1);
  });

  it('does nothing without a member id (never writes the first member setting)', async () => {
    seed({ setupBy: 'm1' });
    await markSecondMemberOnboardingDone('');
    const db = await getDb();
    expect(await db.get('settings', 'M::onboarding_done')).toBeUndefined();
  });
});

describe('defaultAccountRows (wizard step 3)', () => {
  it('prefills exactly Kas + Bank for the signed-in member in a new household', () => {
    let i = 0;
    const rows = defaultAccountRows({ id: 'm2', display_name: 'Budi' }, () => 'k' + ++i, false);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.name)).toEqual(['Kas - Budi', 'Bank - Budi']);
    expect(rows.map((r) => r.kind)).toEqual(['cash', 'bank']);
    // Owner is implicit now: each member adds accounts under their own name (2026-12-12).
    expect(rows.every((r) => r.currency === 'IDR' && r.balance === '')).toBe(true);
    expect(rows.map((r) => r.key)).toEqual(['k1', 'k2']);
  });

  it('prefills nothing when the household already has accounts (edit / review mode)', () => {
    expect(defaultAccountRows({ id: 'm2', display_name: 'Budi' }, () => 'k', true)).toEqual([]);
  });

  it('falls back to "Saya" when the member row is unavailable', () => {
    const rows = defaultAccountRows(undefined, () => 'k', false);
    expect(rows.map((r) => r.name)).toEqual(['Kas - Saya', 'Bank - Saya']);
  });
});

describe('member avatar setting (wizard step 2)', () => {
  const photo = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

  it('reads the one member-scoped settings row that holds the photo', () => {
    seed({ setupBy: 'm1', settings: [setting('M:m2:avatar', AVATAR_KEY, photo, 'm2')] });
    expect(AVATAR_KEY).toBe('avatar');
    expect(avatarSettingId('m2')).toBe('M:m2:avatar');
    expect(memberAvatar('m2')).toBe(photo);
    expect(memberAvatar('m1')).toBeNull();
    expect(memberAvatar('')).toBeNull();
  });

  it('builds the settings op, including the clear (null) case', () => {
    expect(avatarOp('m2', photo)).toMatchObject({
      entity: 'settings', id: 'M:m2:avatar',
      data: { id: 'M:m2:avatar', member_id: 'm2', key: 'avatar', value: photo }
    });
    expect(avatarOp('m2', null).data?.value).toBeNull();
  });
});
