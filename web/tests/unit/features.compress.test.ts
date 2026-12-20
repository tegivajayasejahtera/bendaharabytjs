import { describe, it, expect } from 'vitest';
import { compressReceipt, CompressError, SIDES, MAX_RECEIPT_BYTES, type CompressDeps } from '../../src/lib/features/receipts/compress';

const blobOf = (n: number, type = 'image/webp') => new Blob([new Uint8Array(n)], { type });
const src = new Blob([new Uint8Array(2_000_000)], { type: 'image/jpeg' });

function deps(sizeFor: (side: number, q: number, type: string) => number, webp = true): CompressDeps & { calls: { side: number; q: number; type: string }[] } {
  const calls: { side: number; q: number; type: string }[] = [];
  return {
    calls,
    webp: () => webp,
    size: async () => ({ width: 1200, height: 900 }),
    encode: async (_f, o) => {
      calls.push({ side: o.maxWidthOrHeight, q: o.initialQuality, type: o.fileType });
      return blobOf(sizeFor(o.maxWidthOrHeight, o.initialQuality, o.fileType), o.fileType);
    }
  };
}

describe('receipt compression', () => {
  it('returns the first result that fits in 300 KB', async () => {
    const d = deps(() => 120_000);
    const r = await compressReceipt(src, d);
    expect(r.bytes).toBe(120_000);
    expect(r.mime).toBe('image/webp');
    expect(r.width).toBe(1200);
    expect(d.calls).toHaveLength(1);
    expect(d.calls[0].side).toBe(1600);
  });
  it('steps quality and size down until it fits', async () => {
    const d = deps((side, q) => (side > 1024 ? 900_000 : q > 0.5 ? 400_000 : 250_000));
    const r = await compressReceipt(src, d);
    expect(r.bytes).toBeLessThanOrEqual(MAX_RECEIPT_BYTES);
    expect(d.calls.some((c) => c.side === 1024)).toBe(true);
    expect(d.calls.length).toBeGreaterThan(3);
  });
  it('falls back to JPEG when WebP encoding is unsupported', async () => {
    const d = deps(() => 100_000, false);
    const r = await compressReceipt(src, d);
    expect(d.calls[0].type).toBe('image/jpeg');
    expect(r.mime).toBe('image/jpeg');
  });
  it('fails clearly when nothing fits and rejects non-images', async () => {
    await expect(compressReceipt(src, deps(() => 5_000_000))).rejects.toBeInstanceOf(CompressError);
    await expect(compressReceipt(new Blob(['x'], { type: 'text/plain' }), deps(() => 1))).rejects.toThrow('Berkas harus berupa foto.');
    expect(SIDES[0]).toBe(1600);
  });
});
