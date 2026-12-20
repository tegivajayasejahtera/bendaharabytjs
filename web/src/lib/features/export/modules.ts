// Export module allowlist + URLs for /ekspor (mirrors server/src/export/modules.js EXPORT_MODULES).
// Pure helpers so unit tests run in node.

export const EXPORT_MODULES = [
  'transactions', 'accounts', 'categories', 'budgets', 'tags', 'members', 'assets', 'investments',
  'investment-trades', 'dca', 'schedule', 'journal', 'info', 'simulations', 'settings', 'rates'
] as const;

export type ExportModuleId = (typeof EXPORT_MODULES)[number];

export const MODULE_LABELS: Record<ExportModuleId, { id: string; en: string }> = {
  transactions: { id: 'Transaksi', en: 'Transactions' },
  accounts: { id: 'Akun & dompet', en: 'Accounts & wallets' },
  categories: { id: 'Kategori', en: 'Categories' },
  budgets: { id: 'Anggaran', en: 'Budgets' },
  tags: { id: 'Tag', en: 'Tags' },
  members: { id: 'Anggota', en: 'Members' },
  assets: { id: 'Aset', en: 'Assets' },
  investments: { id: 'Investasi', en: 'Investments' },
  'investment-trades': { id: 'Transaksi investasi', en: 'Investment trades' },
  dca: { id: 'Rencana DCA', en: 'DCA plans' },
  schedule: { id: 'Jadwal', en: 'Schedule' },
  journal: { id: 'Jurnal', en: 'Journal' },
  info: { id: 'Info penting', en: 'Important info' },
  simulations: { id: 'Simulasi', en: 'Simulations' },
  settings: { id: 'Pengaturan', en: 'Settings' },
  rates: { id: 'Kurs', en: 'Exchange rates' }
};

export function isExportModule(value: string): value is ExportModuleId {
  return (EXPORT_MODULES as readonly string[]).includes(value);
}

export interface ExportRange {
  from: string | null;
  to: string | null;
}

function rangeParams(range: ExportRange): URLSearchParams {
  const q = new URLSearchParams();
  if (range.from) q.set('from', range.from);
  if (range.to) q.set('to', range.to);
  return q;
}

/** GET /api/export.all.xlsx — the date range only affects the Transactions sheet. */
export function allModulesExportUrl(range: ExportRange): string {
  const s = rangeParams(range).toString();
  return '/api/export/all.xlsx' + (s ? '?' + s : '');
}

/** Per-module CSV/XLSX export; date filters are sent only for the transactions module. */
export function moduleExportUrl(format: 'csv' | 'xlsx', mod: ExportModuleId, range: ExportRange): string {
  const q = new URLSearchParams();
  q.set('module', mod);
  if (mod === 'transactions') {
    const dates = rangeParams(range);
    for (const [k, v] of dates) q.set(k, v);
  }
  return '/api/export.' + format + '?' + q.toString();
}
