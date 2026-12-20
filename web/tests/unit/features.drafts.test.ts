import { beforeEach, describe, expect, it } from 'vitest';
import { openBd, metaGet } from '$lib/db/idb';
import { clearDraft, flushDrafts, hasAnyDraft, hasDraft, readDraft, writeDraft } from '$lib/features/drafts/drafts';

let n = 0;
beforeEach(async () => {
  n++;
  await openBd('drafts' + n, 'test');
});

describe('form drafts', () => {
  it('stores nothing for an unknown key', async () => {
    expect(await readDraft('transaksi:baru')).toBeNull();
    expect(await hasDraft('transaksi:baru')).toBe(false);
  });

  it('writes a snapshot and reads it back with a timestamp', async () => {
    writeDraft('transaksi:baru', { amount: '12.000', note: 'Nasi' });
    await flushDrafts();
    const row = await readDraft<{ amount: string; note: string }>('transaksi:baru');
    expect(row?.value).toEqual({ amount: '12.000', note: 'Nasi' });
    expect(typeof row?.saved_at).toBe('string');
    expect(await hasDraft('transaksi:baru')).toBe(true);
  });

  it('coalesces repeated writes into the last snapshot', async () => {
    writeDraft('akun:baru', { name: 'K' });
    writeDraft('akun:baru', { name: 'Kas' });
    await flushDrafts();
    expect((await readDraft<{ name: string }>('akun:baru'))?.value).toEqual({ name: 'Kas' });
  });

  it('clears a draft', async () => {
    writeDraft('tujuan:baru', { name: 'Liburan' });
    await flushDrafts();
    clearDraft('tujuan:baru');
    await new Promise((r) => setTimeout(r, 20));
    expect(await readDraft('tujuan:baru')).toBeNull();
    expect(await metaGet('draft:tujuan:baru')).toBeUndefined();
  });

  it('keeps drafts apart per form key', async () => {
    writeDraft('a', { v: 1 });
    writeDraft('b', { v: 2 });
    await flushDrafts();
    expect((await readDraft<{ v: number }>('a'))?.value.v).toBe(1);
    expect((await readDraft<{ v: number }>('b'))?.value.v).toBe(2);
  });

  it('honours a per-form debounce (wizard writes faster than the 300 ms default)', async () => {
    writeDraft('wizard', { step: 3 }, 0);
    // A 0 ms debounce is still a timeout, so give the event loop one turn.
    await new Promise((r) => setTimeout(r, 10));
    expect((await readDraft<{ step: number }>('wizard'))?.value.step).toBe(3);
  });
});

describe('hasAnyDraft (PWA reload guard)', () => {
  it('is true while any form draft exists and false after every draft is cleared', async () => {
    expect(await hasAnyDraft()).toBe(false);
    writeDraft('transaksi:baru', { expr: '12000' });
    // A queued snapshot counts even before it is persisted.
    expect(await hasAnyDraft()).toBe(true);
    await flushDrafts();
    expect(await hasAnyDraft()).toBe(true);
    clearDraft('transaksi:baru');
    await new Promise((r) => setTimeout(r, 20));
    expect(await hasAnyDraft()).toBe(false);
  });
});