// CategoryGrid/ReceiptStrip render checks for the "catat transaksi" feedback (2026-12-12):
// the grid is always three tiles + "Semua" (four columns, one row), and the receipt actions are
// both present in one .rs__add row instead of stacking.
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import CategoryGrid from '$lib/features/add/CategoryGrid.svelte';
import ReceiptStrip from '$lib/features/receipts/ReceiptStrip.svelte';

const tiles = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, label: 'Kategori ' + id, icon: 'tag', colour: 'cat-1' }));
const noop = () => {};

describe('add sheet markup', () => {
  it('renders exactly three tiles + Semua (four grid items, one row)', () => {
    const { body } = render(CategoryGrid, { props: { tiles, onpick: noop, onmore: noop } });
    expect(body.match(/data-testid="cat-tile"/g)).toHaveLength(3);
    expect(body.match(/data-testid="cat-more"/g)).toHaveLength(1);
    // the "Paling sering dipakai" hint stays above the row
    expect(body).toContain('Paling sering dipakai');
  });

  it('keeps the picked category visible by replacing the third tile', () => {
    // AddSheet passes the pick through preview.tileIds; the grid just renders the three it is given
    const picked = ['a', 'b', 'z'].map((id) => ({ id, label: 'Kategori ' + id, icon: 'tag', colour: 'cat-1' }));
    const { body } = render(CategoryGrid, { props: { tiles: picked, value: 'z', onpick: noop, onmore: noop } });
    expect(body.match(/data-testid="cat-tile"/g)).toHaveLength(3);
    expect(body).toMatch(/data-id="z"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-id="z"/);
  });

  // Ani, 2026-12-12: a category that does not exist yet can be created from the add sheet, so the
  // row carries a quiet "Tambah kategori" action next to the hint and the tiles stay one row of four.
  it('offers "Tambah kategori" next to the hint when oncreate is given', () => {
    const { body } = render(CategoryGrid, { props: { tiles, onpick: noop, onmore: noop, oncreate: noop } });
    expect(body).toContain('data-testid="cat-new"');
    expect(body).toContain('Tambah kategori');
    expect(body.match(/data-testid="cat-tile"/g)).toHaveLength(3);
    expect(body.match(/data-testid="cat-more"/g)).toHaveLength(1);
  });

  it('hides the create action where the grid picks an account (transfer)', () => {
    const { body } = render(CategoryGrid, { props: { tiles, onpick: noop, onmore: noop, label: 'Ke akun' } });
    expect(body).not.toContain('data-testid="cat-new"');
  });

  it('renders both receipt actions inside one row', () => {
    const { body } = render(ReceiptStrip, { props: { txId: 'tx-404', editable: true } });
    expect(body).toContain('rs__add');
    expect(body).toContain('Ambil foto struk');
    expect(body).toContain('Pilih dari galeri');
  });
});
