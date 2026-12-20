import { describe, expect, it } from 'vitest';
import { backupFilename, RESTORE_COMMAND, V2_IMPORT_COMMAND } from '../../src/lib/features/backup/model';

describe('backup page helpers', () => {
  it('uses the exact CLI commands shown to admins', () => {
    expect(RESTORE_COMMAND).toBe('node server/src/cli.js restore <backup.db>');
    expect(V2_IMPORT_COMMAND).toBe('node server/src/import/v2-cli.js <v2.db> <email> [--mode couple] [--dry-run]');
  });

  it('reads a safe filename from Content-Disposition and falls back by date', () => {
    expect(backupFilename('attachment; filename="bendahara-2026-12-19.db"', '2026-12-19')).toBe('bendahara-2026-12-19.db');
    expect(backupFilename("attachment; filename*=UTF-8''bendahara-2026-12-18.db", '2026-12-19')).toBe('bendahara-2026-12-18.db');
    expect(backupFilename(null, '2026-12-19')).toBe('bendahara-2026-12-19.db');
    expect(backupFilename('attachment; filename="../../etc/passwd"', '2026-12-19')).toBe('bendahara-2026-12-19.db');
    expect(backupFilename('attachment; filename="bad name.db"', '2026-12-19')).toBe('bendahara-2026-12-19.db');
    expect(backupFilename('', 'not-a-date')).toBe('bendahara-backup.db');
  });
});
