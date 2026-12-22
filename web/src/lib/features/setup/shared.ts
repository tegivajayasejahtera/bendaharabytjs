// Shared helpers for the setup wizard steps.
import { ledger } from '$lib/stores/ledger.svelte';
import type { AccountKind, Setting } from '$lib/api/types';
import type { RepoOp } from '$lib/db/repo';
import { t } from '$lib/i18n/lang.svelte';

export interface StepApi {
  /** Returns an Indonesian error message, or null when the step may be committed. */
  validate(): string | null;
  /** Writes the step's rows with one repo.batch. */
  commit(): Promise<void>;
}

export const STEP_TITLES = [
  'Mode', 'Anggota', 'Dompet dan saldo awal', 'Kartu kredit', 'Utang dan piutang', 'Kategori', 'Anggaran bulanan', 'Tagihan dan pemasukan rutin', 'Target tabungan', 'Selesai'
];
export const STEP_TITLES_EN = [
  'Mode', 'Members', 'Accounts & opening balances', 'Credit cards', 'Loans & receivables', 'Categories', 'Monthly budgets', 'Recurring bills & income', 'Savings goals', 'Done'
];
export const OPTIONAL_STEPS = new Set([4, 5, 7, 8, 9]);

export function uniqueNames(names: string[]): boolean {
  const s = names.map((n) => n.trim().toLowerCase());
  return new Set(s).size === s.length;
}

export const dayOptions = () => Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));

/** One editable row on wizard step 3 (accounts). */
export interface SeedAccountRow {
  key: string;
  name: string;
  kind: AccountKind;
  currency: string;
  balance: string;
}

/**
 * Step-3 defaults for a household that has no account yet: exactly two rows — "Kas - <nama>" (cash) and
 * "Bank - <nama>" (bank), both owned by the signed-in member (feedback round 2026-12-11).
 * Returns [] when accounts already exist, so edit mode / review mode never reinstates defaults.
 */
export function defaultAccountRows(
  member: { id: string; display_name: string } | undefined,
  newKey: () => string,
  hasAccounts: boolean
): SeedAccountRow[] {
  if (hasAccounts) return [];
  const name = member?.display_name?.trim() || t('Saya', 'Me');
  return [
    { key: newKey(), name: t('Kas - ', 'Cash - ') + name, kind: 'cash', currency: 'IDR', balance: '' },
    { key: newKey(), name: 'Bank - ' + name, kind: 'bank', currency: 'IDR', balance: '' }
  ];
}

// ---------------------------------------------------------------- member photo (2026-12-12)

/** Member-scoped setting key holding the profile photo data URL. */
export const AVATAR_KEY = 'avatar';
/** Stored photo is a square, at most this many pixels per side. */
export const AVATAR_SIDE = 128;
/** JPEG quality for the stored photo (a 128 px crop stays well under the cap). */
export const AVATAR_QUALITY = 0.72;
/** The server allowlist caps the data URL at 60 000 characters (server/src/sync/rules.js). */
export const MAX_AVATAR_CHARS = 60000;

/** Settings row id for one member's photo. */
export function avatarSettingId(memberId: string): string {
  return 'M:' + memberId + ':' + AVATAR_KEY;
}

/** Stored photo data URL for a member, or null when they have none. */
export function memberAvatar(memberId: string | null | undefined): string | null {
  if (!memberId) return null;
  const row = ledger.get('settings', avatarSettingId(memberId)) as Setting | undefined;
  return typeof row?.value === 'string' && row.value ? row.value : null;
}

/** Settings op writing a member's photo; `value: null` clears it. */
export function avatarOp(memberId: string, value: string | null): RepoOp {
  const id = avatarSettingId(memberId);
  return { entity: 'settings', id, data: { id, member_id: memberId, key: AVATAR_KEY, value } };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(t('Foto tidak bisa dibaca.', 'Photo could not be read.')));
    img.src = src;
  });
}

/**
 * Compresses a picked image into a centre-cropped square JPEG data URL (2026-12-12).
 * Side <= 128 px, quality 0.72, then lower quality if the string still exceeds the allowlist cap.
 */
export async function compressAvatar(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error(t('Berkas harus berupa foto.', 'The file must be a photo.'));
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error(t('Foto tidak bisa dibaca.', 'Photo could not be read.'));
    const crop = Math.min(w, h);
    const side = Math.min(AVATAR_SIDE, crop);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = side;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('Foto tidak bisa diproses.', 'Photo could not be processed.'));
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (w - crop) / 2, (h - crop) / 2, crop, crop, 0, 0, side, side);
    for (const quality of [AVATAR_QUALITY, 0.6, 0.45]) {
      const data = canvas.toDataURL('image/jpeg', quality);
      if (data.length <= MAX_AVATAR_CHARS) return data;
    }
    throw new Error(t('Foto terlalu besar. Coba foto lain.', 'Photo is too large. Try another photo.'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
