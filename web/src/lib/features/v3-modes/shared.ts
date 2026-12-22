// Shared helpers for the v3 mode pages (formatting, labels, small DOM utilities).
import { ApiError } from '$lib/api/client';
import { formatMoney, formatDate, formatCompact } from '$lib/i18n/format';
import { parseMinorText, minorToText } from '$lib/features/accounts/moneytext';
import { session } from '$lib/stores/session.svelte';
import { t, currentLang } from '$lib/i18n/lang.svelte';

export function baseCur(): string {
  return session.me?.ledger.base_currency ?? 'IDR';
}

export function money(amount: number, currency = baseCur()): string {
  return formatMoney(Number.isFinite(amount) ? amount : 0, currency);
}

export function compactMoney(amount: number, currency = baseCur()): string {
  if (currency === 'IDR') return formatCompact(amount);
  return formatMoney(amount, currency);
}

/** Parse a grouped money field (e.g. "12.000") into minor units. */
export function parseMoneyField(text: string, currency = baseCur()): number | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  return parseMinorText(t, currency);
}

/** Minor units -> editable grouped text for MoneyInput. */
export function moneyField(minor: number, currency = baseCur()): string {
  if (!Number.isFinite(minor) || minor === 0) return '';
  return minorToText(minor, currency);
}

/** Parse a plain integer input (for months, counts, thresholds typed as digits). */
export function parseIntField(text: string | number | null | undefined): number | null {
  if (typeof text === 'number') return Number.isInteger(text) ? text : null;
  const digits = String(text ?? '').replace(/[^0-9]/g, '');
  if (!digits) return null;
  const n = Number(digits);
  return Number.isSafeInteger(n) ? n : null;
}

export function errorText(e: unknown, fallback = t('Terjadi kesalahan. Coba lagi.', 'Something went wrong. Try again.')): string {
  if (e instanceof ApiError) {
    if (e.status === 423) {
      if (e.code === 'pin_locked') return t('Aplikasi terkunci. Masukkan PIN aplikasi untuk membukanya.', 'The app is locked. Enter the app PIN to unlock.');
      if (e.code === 'org_pin_required') return t('Ruang bisnis terkunci. Masukkan PIN organisasi untuk membuka.', 'The business space is locked. Enter the organization PIN to unlock.');
      return t('Ruang terkunci. Buka kunci ruang untuk melanjutkan.', 'The space is locked. Unlock it first.');
    }
    if (e.code === 'offline_only') return t('Fitur ini memerlukan koneksi internet. Coba lagi saat perangkat tersambung.', 'This feature needs an internet connection. Try again when online.');
    if (e.code === 'offline_no_cache') return t('Tidak ada koneksi. Data ini belum pernah dimuat di perangkat ini.', 'You are offline and this data has not been loaded on this device yet.');
    if (e.status === 0) return t('Tidak ada koneksi ke server. Periksa jaringan. Lalu coba lagi.', 'No connection to the server. Check your network and try again.');
    if (e.status === 401) return e.message || t('Sesi berakhir. Masuk lagi.', 'Session expired. Please sign in again.');
    if (e.message) return e.message;
    return fallback;
  }
  if (e instanceof Error && e.message) return e.message;
  return fallback;
}

export function isLockError(e: unknown): boolean {
  return e instanceof ApiError && e.status === 423;
}

export const MODE_LABEL: Record<string, string> = { personal: 'Pribadi', couple: 'Pasangan', business: 'Bisnis' };
const MODE_LABEL_EN: Record<string, string> = { personal: 'Personal', couple: 'Couple', business: 'Business' };

export function modeLabel(mode?: string | null): string {
  const k = mode ?? '';
  return t(MODE_LABEL[k] ?? k, MODE_LABEL_EN[k] ?? k);
}

export const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner',
  manager: 'Manager',
  admin: 'Admin',
  member: 'Anggota',
  viewer: 'Pengamat'
};

export function roleLabel(role?: string | null): string {
  if (!role) return t('Anggota', 'Member');
  const id = ROLE_LABEL[role] ?? role;
  const en = { Owner: 'Owner', Manager: 'Manager', Admin: 'Admin', Anggota: 'Member', Pengamat: 'Viewer' }[id] ?? id;
  return t(id, en);
}

export const ACCOUNT_KIND_LABEL: Record<string, string> = {
  cash: 'Tunai',
  bank: 'Bank',
  ewallet: 'E-wallet',
  credit_card: 'Kartu kredit',
  loan_payable: 'Pinjaman',
  loan_receivable: 'Piutang'
};

export function kindLabel(kind?: string | null): string {
  if (!kind) return t('Dompet', 'Wallet');
  const id = ACCOUNT_KIND_LABEL[kind] ?? kind;
  const en = { Tunai: 'Cash', Bank: 'Bank', 'E-wallet': 'E-wallet', 'Kartu kredit': 'Credit card', Pinjaman: 'Loan', Piutang: 'Receivable' }[id] ?? id;
  return t(id, en);
}

export function initialsOf(name?: string | null): string {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0].charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
  return (first + last).toUpperCase();
}

export function dateOf(iso?: string | null): string {
  return iso ? String(iso).slice(0, 10) : '';
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return new Intl.DateTimeFormat(currentLang() === 'en' ? 'en-US' : 'id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
  } catch {
    return String(iso);
  }
}

export function formatDateTimeShort(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return new Intl.DateTimeFormat(currentLang() === 'en' ? 'en-US' : 'id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
  } catch {
    return String(iso);
  }
}

/** Relative remaining time for invite codes. */
export function expiryLabel(iso?: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diff = ts - Date.now();
  if (diff <= 0) return t('Sudah kedaluwarsa', 'Expired');
  const mins = Math.ceil(diff / 60000);
  if (mins < 60) return t('Berlaku ' + mins + ' menit lagi', 'Valid for ' + mins + ' more minutes');
  const hours = Math.round(diff / 3600000);
  if (hours <= 24) return t('Berlaku ' + hours + ' jam lagi', 'Valid for ' + hours + ' more hours');
  return t('Berlaku sampai ' + formatDateTimeShort(iso), 'Valid until ' + formatDateTimeShort(iso));
}

export function isExpired(iso?: string | null): boolean {
  if (!iso) return false;
  const ts = Date.parse(iso);
  return !Number.isNaN(ts) && ts <= Date.now();
}

export function isOwnerNow(): boolean {
  return session.publicRole === 'owner' || session.currentSpace?.is_owner === true;
}

export function addDaysStr(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dt.getUTCDate()).padStart(2, '0');
}

export function lastDayStr(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month, 0));
  return String(d.getUTCDate()).padStart(2, '0');
}

export function shortDate(date: string): string {
  return formatDate(date, { short: true });
}

export function relDate(date: string, today = session.today): string {
  if (!date) return '';
  if (date === today) return t('Hari ini', 'Today');
  return formatDate(date, { weekday: true, short: date.slice(0, 4) === today.slice(0, 4) });
}

/** Copy text to the clipboard with a legacy fallback. Resolves true on success. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(t('Gambar tidak dapat dibaca.', 'The image could not be read.')));
    img.src = src;
  });
}

/**
 * Read an image file into a compact data URL (<= maxBytes) for the space logo.
 * Resizes to a square-ish thumbnail and falls back from WebP to JPEG/PNG.
 */
export async function fileToLogoDataUrl(file: File, maxBytes = 118000): Promise<string> {
  if (!file || !file.type.startsWith('image/')) throw new Error(t('Pilih berkas gambar PNG, JPG, atau WebP.', 'The file must be an image (PNG, JPG, or WebP).'));
  if (file.size > 8 * 1024 * 1024) throw new Error(t('Ukuran gambar maksimal 8 MB.', 'Image size is at most 8 MB.'));
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    let dim = 256;
    for (let attempt = 0; attempt < 5; attempt++) {
      const scale = Math.min(1, dim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
      const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error(t('Browser tidak mendukung pengolahan gambar.', 'The browser does not support image processing.'));
      ctx.drawImage(img, 0, 0, w, h);
      const webp = canvas.toDataURL('image/webp', 0.85);
      if (webp.startsWith('data:image/webp') && webp.length <= maxBytes) return webp;
      for (const q of [0.8, 0.65, 0.5, 0.35]) {
        const jpg = canvas.toDataURL('image/jpeg', q);
        if (jpg.length <= maxBytes) return jpg;
      }
      dim = Math.round(dim * 0.65);
    }
    throw new Error(t('Ukuran berkas logo masih terlalu besar setelah dikompres. Pilih gambar lain.', 'The logo is still too large after compressing. Try another image.'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
