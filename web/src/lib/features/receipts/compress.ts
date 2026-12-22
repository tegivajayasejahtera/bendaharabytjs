// On-device receipt compression (SPEC §8.16): WebP (JPEG fallback), long side <= 1600 px, result <= 300 KB.
import imageCompression from 'browser-image-compression';
import { t } from '$lib/i18n/lang.svelte';

export const MAX_RECEIPT_BYTES = 300 * 1024;
export const MAX_RECEIPTS_PER_TX = 3;
export const SIDES = [1600, 1280, 1024, 800, 640];

export interface EncodeOptions { maxSizeMB: number; maxWidthOrHeight: number; fileType: string; initialQuality: number }
export interface CompressDeps {
  encode(file: Blob, o: EncodeOptions): Promise<Blob>;
  size(blob: Blob): Promise<{ width: number; height: number }>;
  webp(): boolean;
}
export interface Compressed { blob: Blob; mime: 'image/webp' | 'image/jpeg' | 'image/png'; width: number; height: number; bytes: number }

export class CompressError extends Error {}

function supportsWebp(): boolean {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    return c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    return false;
  }
}

const defaultDeps: CompressDeps = {
  encode: (file, o) =>
    imageCompression(file as File, { maxSizeMB: o.maxSizeMB, maxWidthOrHeight: o.maxWidthOrHeight, fileType: o.fileType, initialQuality: o.initialQuality, useWebWorker: true, alwaysKeepResolution: false }),
  size: async (blob) => {
    if (typeof createImageBitmap === 'function') {
      const bm = await createImageBitmap(blob);
      const s = { width: bm.width, height: bm.height };
      bm.close?.();
      return s;
    }
    return await new Promise((res, rej) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        res({ width: img.naturalWidth, height: img.naturalHeight });
        URL.revokeObjectURL(url);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        rej(new CompressError(t('Gagal membaca foto.', 'Photo could not be read.')));
      };
      img.src = url;
    });
  },
  webp: supportsWebp
};

/** Shrinks the side and quality step by step until the file fits; throws when even the smallest step is too big. */
export async function compressReceipt(file: Blob, deps: CompressDeps = defaultDeps, limit = MAX_RECEIPT_BYTES): Promise<Compressed> {
  if (!file.type.startsWith('image/')) throw new CompressError(t('Berkas harus berupa foto.', 'The file must be a photo.'));
  const types = deps.webp() ? ['image/webp', 'image/jpeg'] : ['image/jpeg'];
  const target = Math.min(0.29, (limit * 0.97) / (1024 * 1024));
  for (const side of SIDES) {
    for (const q of [0.8, 0.6, 0.45]) {
      const fileType = types[0];
      let out: Blob;
      try {
        out = await deps.encode(file, { maxSizeMB: target, maxWidthOrHeight: side, fileType, initialQuality: q });
      } catch {
        throw new CompressError(t('Foto tidak bisa diproses.', 'Photo could not be processed.'));
      }
      if (out.size <= limit && out.size > 0) {
        const dims = await deps.size(out);
        const mime = (out.type === 'image/webp' || out.type === 'image/png' ? out.type : 'image/jpeg') as Compressed['mime'];
        return { blob: out, mime, width: Math.min(4096, dims.width), height: Math.min(4096, dims.height), bytes: out.size };
      }
    }
  }
  throw new CompressError(t('Ukuran berkas foto masih terlalu besar setelah dikompres. Pilih foto lain.', 'Photo is too large to shrink. Try another photo.'));
}
