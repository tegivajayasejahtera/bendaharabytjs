// Pure helpers and exact CLI strings for the backup & admin page.

export const RESTORE_COMMAND = 'node server/src/cli.js restore <backup.db>';
export const V2_IMPORT_COMMAND = 'node server/src/import/v2-cli.js <v2.db> <email> [--mode couple] [--dry-run]';

/** Pick a safe .db filename from Content-Disposition, falling back to bendahara-<today>.db. */
export function backupFilename(disposition: string | null | undefined, today: string): string {
  const raw = String(disposition ?? '');
  let name = '';
  const star = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;]+)/i.exec(raw);
  if (star) {
    try {
      name = decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      name = '';
    }
  }
  if (!name) {
    const plain = /filename\s*=\s*"([^"]+)"/i.exec(raw) ?? /filename\s*=\s*([^;]+)/i.exec(raw);
    name = plain?.[1]?.trim().replace(/^"|"$/g, '') ?? '';
  }
  if (name && !/[\\/\r\n]/.test(name) && /^[A-Za-z0-9._-]+$/.test(name)) return name;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : 'backup';
  return 'bendahara-' + day + '.db';
}
