// UI copy shared across features (Bahasa Indonesia). Screen-specific copy lives next to the screen.
import type { AccountKind, TxKind, RecurringFreq, LoanMethod } from '$lib/api/types';

export const APP_NAME = 'Bendahara';

/** Document title for a route. Home reads "Bendahara — Beranda"; every other page reads "<page> — Bendahara". */
export function pageTitle(name: string): string {
  return name === 'Beranda' ? `${APP_NAME} — ${name}` : `${name} — ${APP_NAME}`;
}

export const TX_KIND_LABEL: Record<TxKind, string> = {
  expense: 'Pengeluaran', income: 'Pemasukan', transfer: 'Transfer', adjustment: 'Penyesuaian saldo'
};

export const ACCOUNT_KIND_LABEL: Record<AccountKind, string> = {
  cash: 'Tunai', bank: 'Bank', ewallet: 'Dompet digital', credit_card: 'Kartu kredit', loan_payable: 'Utang', loan_receivable: 'Piutang'
};

export const ACCOUNT_GROUP_LABEL = {
  cashbank: 'Kas dan bank', card: 'Kartu kredit', payable: 'Utang', receivable: 'Piutang', archived: 'Diarsipkan'
} as const;

export const FREQ_LABEL: Record<RecurringFreq, string> = {
  daily: 'Harian', weekly: 'Mingguan', monthly: 'Bulanan', yearly: 'Tahunan'
};

export const LOAN_METHOD_LABEL: Record<LoanMethod, string> = {
  annuity: 'Anuitas', flat: 'Bunga flat', none: 'Tanpa bunga'
};

export const COLOUR_NAMES: Record<string, string> = {
  'cat-0': 'Abu-abu', 'cat-1': 'Oranye', 'cat-2': 'Hijau', 'cat-3': 'Biru', 'cat-4': 'Kuning', 'cat-5': 'Ungu',
  'cat-6': 'Merah', 'cat-7': 'Tosca', 'cat-8': 'Merah muda', 'cat-9': 'Hijau muda', 'cat-10': 'Cokelat', 'cat-11': 'Biru tua'
};

/** Every colour picker offers this one shared palette: 12 common colours at most (SPEC §10.3). */
export const COLOURS = ['cat-0', 'cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6', 'cat-7', 'cat-8', 'cat-9', 'cat-10', 'cat-11'] as const;

