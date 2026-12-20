import { beforeEach, describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { openBd, metaGet, metaSet } from '$lib/db/idb';
import { flushDrafts, writeDraft } from '$lib/features/drafts/drafts';
import {
  DRAFT_MAX_AGE_MS, draftKey, isDraftExpired, isDraftMeaningful, persistDraft, resumeDraft
} from '$lib/features/drafts/snapshot';
import DraftBanner from '$lib/features/drafts/DraftBanner.svelte';

const DAY = 24 * 60 * 60 * 1000;
let n = 0;
beforeEach(async () => {
  n++;
  await openBd('draftsnap' + n, 'test');
});

describe('draft snapshot rules', () => {
  it('builds one key per form and mode', () => {
    expect(draftKey('akun')).toBe('akun:baru');
    expect(draftKey('akun', null)).toBe('akun:baru');
    expect(draftKey('akun', '')).toBe('akun:baru');
    expect(draftKey('akun', 'acc_1')).toBe('akun:acc_1');
  });

  it('expires a draft after 30 days', () => {
    const now = Date.parse('2026-12-12T10:00:00.000Z');
    expect(DRAFT_MAX_AGE_MS).toBe(30 * DAY);
    expect(isDraftExpired(new Date(now - 1000).toISOString(), now)).toBe(false);
    expect(isDraftExpired(new Date(now - 29 * DAY).toISOString(), now)).toBe(false);
    expect(isDraftExpired(new Date(now - 31 * DAY).toISOString(), now)).toBe(true);
    expect(isDraftExpired(null, now)).toBe(true);
    expect(isDraftExpired(undefined, now)).toBe(true);
    expect(isDraftExpired('bukan tanggal', now)).toBe(true);
  });

  it('treats an untouched form as meaningless', () => {
    const baseline = { name: '', amount: 0, include: true };
    expect(isDraftMeaningful(baseline, baseline)).toBe(false);
    expect(isDraftMeaningful({ ...baseline, name: '   ' }, baseline)).toBe(false);
    expect(isDraftMeaningful({ ...baseline, name: 'Kas' }, baseline)).toBe(true);
    expect(isDraftMeaningful({ ...baseline, amount: 5000 }, baseline)).toBe(true);
    expect(isDraftMeaningful({ ...baseline, include: false }, baseline)).toBe(true);
    expect(isDraftMeaningful(null, baseline)).toBe(false);
  });

  it('treats empty string and null as the same empty value', () => {
    expect(isDraftMeaningful({ note: null }, { note: '' })).toBe(false);
    expect(isDraftMeaningful({ note: '' }, { note: null })).toBe(false);
    expect(isDraftMeaningful({ note: 'halo' }, { note: null })).toBe(true);
  });

  it('compares edit-mode snapshots against the values the form opened with', () => {
    const baseline = { name: 'BCA', amount: 1000 };
    expect(isDraftMeaningful({ name: 'BCA', amount: 1000 }, baseline)).toBe(false);
    expect(isDraftMeaningful({ name: 'BCA', amount: 2000 }, baseline)).toBe(true);
  });
});

describe('draft persistence', () => {
  it('returns null when nothing was stored', async () => {
    expect(await resumeDraft('kategori:baru', { name: '' })).toBeNull();
  });

  it('stores a meaningful snapshot and resumes it', async () => {
    const baseline = { name: '', amount: 0 };
    persistDraft('akun:baru', { name: 'Kas', amount: 0 }, baseline);
    await flushDrafts();
    expect(await resumeDraft<{ name: string; amount: number }>('akun:baru', baseline)).toEqual({ name: 'Kas', amount: 0 });
  });

  it('drops the draft once every field is back to the opening state', async () => {
    const baseline = { name: '', amount: 0 };
    writeDraft('tujuan:baru', { name: 'Liburan', amount: 100 });
    await flushDrafts();
    persistDraft('tujuan:baru', { name: '', amount: 0 }, baseline);
    await new Promise((r) => setTimeout(r, 20));
    expect(await metaGet('draft:tujuan:baru')).toBeUndefined();
    expect(await resumeDraft('tujuan:baru', baseline)).toBeNull();
  });

  it('refuses a stale draft and clears it', async () => {
    const baseline = { name: '' };
    const old = new Date(Date.now() - 31 * DAY).toISOString();
    await metaSet('draft:pinjaman:baru', { saved_at: old, value: { name: 'Bank' } });
    expect(await resumeDraft('pinjaman:baru', baseline)).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(await metaGet('draft:pinjaman:baru')).toBeUndefined();
  });

  it('refuses an untouched draft and clears it', async () => {
    await metaSet('draft:tag:baru', { saved_at: new Date().toISOString(), value: { newName: '  ' } });
    expect(await resumeDraft('tag:baru', { newName: '' })).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(await metaGet('draft:tag:baru')).toBeUndefined();
  });
});

describe('draft banner markup', () => {
  it('shows the calm resume notice with a "Mulai baru" action', () => {
    const { body } = render(DraftBanner, { props: { onrestart: () => {} } });
    expect(body).toContain('data-testid="draft-banner"');
    expect(body).toContain('Draf dilanjutkan');
    expect(body).toContain('Mulai baru');
  });
});
