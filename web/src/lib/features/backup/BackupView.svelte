<script lang="ts">
  import { base } from '$app/paths';
  import { apiUrl, ApiError } from '$lib/api/client';
  import Alert from '$lib/ui/Alert.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { toast, ui } from '$lib/stores/ui.svelte';
  import { goLogin } from '$lib/boot.svelte';
  import { errorText } from '$lib/features/v3-wealth/shared';
  import { t } from '$lib/i18n/lang.svelte';
  import { backupFilename, RESTORE_COMMAND, V2_IMPORT_COMMAND } from './model';

  const isAdmin = $derived(session.me?.is_instance_admin === true);
  const offline = $derived(!ui.online);

  let downloading = $state(false);
  let downloadError = $state('');
  let downloadNotice = $state('');
  let copied = $state<'restore' | 'v2' | ''>('');
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;

  function backupErrorText(e: unknown): string {
    if (e instanceof ApiError) {
      if (e.status === 401) return t('Sesi berakhir. Masuk lagi.', 'Session expired. Please sign in again.');
      if (e.status === 403) return t('Hanya admin server yang bisa mengunduh cadangan basis data.', 'Database backup is limited to the instance admin.');
      if (e.status === 429) {
        const secs = Number((e.details as { retry_after_s?: unknown } | undefined)?.retry_after_s);
        if (Number.isFinite(secs) && secs > 0) {
          return t('Tunggu ' + Math.ceil(secs) + ' detik sebelum mengunduh lagi.', 'Wait ' + Math.ceil(secs) + ' seconds before downloading again.');
        }
        return t('Batas unduhan tercapai. Coba lagi sebentar lagi.', 'Too many downloads. Try again shortly.');
      }
      if (e.code === 'empty_backup') return t('Berkas cadangan dari server kosong. Coba unduh lagi atau periksa server.', 'The backup file from the server is empty. Try again or check the server.');
      if (e.status >= 500) return t('Server gagal membuat cadangan. Coba lagi nanti.', 'The server could not create the backup. Try again later.');
      if (e.message) return e.message;
    }
    return errorText(e, t('Gagal mengunduh cadangan. Coba lagi.', 'Backup could not be downloaded. Try again.'));
  }

  async function downloadBackup() {
    if (downloading) return;
    downloading = true;
    downloadError = '';
    downloadNotice = '';
    try {
      const res = await fetch(apiUrl('/backup.db'), {
        method: 'GET',
        credentials: 'same-origin',
        redirect: 'manual',
        headers: { Accept: 'application/vnd.sqlite3, application/json' }
      });
      if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400) || res.status === 401) {
        throw new ApiError(401, 'unauthorized', '');
      }
      if (!res.ok) {
        let code = 'http_' + res.status;
        let message = '';
        let details: unknown;
        try {
          const data = (await res.json()) as { code?: string; error?: string; details?: unknown };
          code = data.code ?? code;
          message = data.error ?? '';
          details = data.details;
        } catch {
          /* error body is not JSON */
        }
        throw new ApiError(res.status, code, message, details);
      }
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (ctype.includes('text/html')) throw new ApiError(401, 'unauthorized', '');
      const blob = await res.blob();
      if (blob.size === 0) throw new ApiError(500, 'empty_backup', '');
      const filename = backupFilename(res.headers.get('content-disposition'), session.today);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      downloadNotice = t('Cadangan diunduh sebagai ' + filename + '.', 'Backup downloaded as ' + filename + '.');
      toast(downloadNotice, { tone: 'success' });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        goLogin();
        return;
      }
      downloadError = backupErrorText(e);
    } finally {
      downloading = false;
    }
  }

  async function copyCommand(text: string, which: 'restore' | 'v2') {
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(text);
      copied = which;
      toast(t('Perintah disalin.', 'Command copied.'), { tone: 'success' });
      if (copiedTimer) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        if (copied === which) copied = '';
      }, 2000);
    } catch {
      toast(t('Gagal menyalin perintah. Pilih teks perintah. Lalu salin secara manual.', 'Copy failed. Select the command text and copy manually.'), { tone: 'error' });
    }
  }
</script>

<div class="bd-page vw-page">
  {#if !isAdmin}
    <section class="v3-card v3-card--pad vw-stack" aria-labelledby="bk-admin-title" data-testid="backup-admin-only">
      <div class="v3-sechead">
        <h2 class="v3-sectitle" id="bk-admin-title">{t('Cadangan basis data khusus admin server', 'Database backup is limited to the instance admin')}</h2>
        <Badge tone="neutral">{t('Khusus admin', 'Admin only')}</Badge>
      </div>
      <p class="v3-hint">
        {t(
          'Admin server adalah pengguna pertama yang mendaftar di pemasangan ini. Hanya admin tersebut yang bisa mengunduh cadangan basis data. Kamu tetap bisa mengekspor data ruang aktif ke XLSX atau CSV.',
          'Only the first registered user of this instance (instance admin) can download the database backup. Your account can still export the active space data to XLSX or CSV.'
        )}
      </p>
      <Alert tone="info">
        {t('Untuk cadangan atau laporan, ekspor data ruang aktif dari halaman Ekspor.', 'Need data for backup or reporting? Export the active space data from the Export page.')}
      </Alert>
      <div class="v3-actions">
        <Button variant="primary" icon="download" href={base + '/ekspor'}>{t('Ekspor data ruang', 'Export space data')}</Button>
        <Button variant="secondary" icon="paperclip" href={base + '/impor'}>{t('Info migrasi v2', 'v2 migration info')}</Button>
      </div>
    </section>
  {:else}
    <section class="v3-card v3-card--pad vw-stack" aria-labelledby="bk-db-title" data-testid="backup-admin">
      <div class="v3-sechead">
        <h2 class="v3-sectitle" id="bk-db-title">{t('Cadangan basis data', 'Database backup')}</h2>
        <Badge tone="success">{t('Admin server', 'Instance admin')}</Badge>
      </div>
      <p class="v3-hint">
        {t(
          'Unduh salinan SQLite yang konsisten dari seluruh basis data Bendahara. Salinan ini mencakup semua akun dan ruang. Simpan berkas ini di tempat aman karena isinya tidak terenkripsi.',
          'Download a consistent SQLite snapshot of the entire instance database: all accounts and all spaces. Keep this file somewhere safe because its contents are not encrypted.'
        )}
      </p>
      {#if offline}<Alert tone="info">{t('Sambungkan ke server untuk mengunduh cadangan.', 'Connection required to download the backup.')}</Alert>{/if}
      {#if downloadError}
        <Alert tone="error" title={t('Gagal mengunduh cadangan', 'Backup could not be downloaded')} onclose={() => (downloadError = '')}>{downloadError}</Alert>
      {/if}
      {#if downloadNotice}
        <Alert tone="success" onclose={() => (downloadNotice = '')}>{downloadNotice}</Alert>
      {/if}
      <div class="v3-actions">
        <Button variant="primary" icon="download" loading={downloading} disabled={downloading || offline} onclick={() => void downloadBackup()} data-testid="backup-db">
          {t('Unduh cadangan basis data', 'Download database backup')}
        </Button>
        <Button variant="secondary" icon="download" href={base + '/ekspor'}>{t('Ekspor data ruang', 'Export space data')}</Button>
      </div>
      <p class="v3-note">
        {t(
          'Berkas .db berisi seluruh basis data Bendahara. Server membatasi unduhan hingga 1 kali per menit. Untuk membuat cadangan terjadwal, jalankan perintah CLI backup dari cron atau systemd.',
          'The .db file contains the whole instance database. The server limits downloads to one per minute. For scheduled backups, run the backup CLI command from cron or systemd.'
        )}
      </p>
    </section>

    <section class="v3-card v3-card--pad vw-stack" aria-labelledby="bk-restore-title">
      <h2 class="v3-sectitle" id="bk-restore-title">{t('Pulihkan dari cadangan', 'Restore from a backup')}</h2>
      <p class="v3-hint">
        {t(
          'Pulihkan basis data dari terminal server, bukan dari browser. Hentikan layanan Bendahara sebelum mengganti basis data agar tidak sedang digunakan.',
          'Restore runs from the server terminal, not from the browser. Stop the Bendahara service first so the database is not in use while it is swapped.'
        )}
      </p>
      <ol class="bk-steps">
        <li>{t('Hentikan layanan Bendahara (systemd atau proses server).', 'Stop the Bendahara service (systemd or the server process).')}</li>
        <li>
          {t('Jalankan perintah pemulihan dari folder utama repositori:', 'Run the restore command from the repository root:')}
          <div class="bk-codewrap">
            <pre class="bk-code" aria-label={t('Perintah pemulihan basis data', 'Database restore command')}><code>{RESTORE_COMMAND}</code></pre>
            <Button variant="secondary" size="sm" icon="copy" onclick={() => void copyCommand(RESTORE_COMMAND, 'restore')}>
              {copied === 'restore' ? t('Disalin', 'Copied') : t('Salin', 'Copy')}
            </Button>
          </div>
        </li>
        <li>{t('Jalankan kembali layanan Bendahara.', 'Start the Bendahara service again.')}</li>
      </ol>
      <p class="v3-note">
        {t(
          'Bendahara memeriksa berkas cadangan sebelum memakainya. Bendahara memindahkan basis data lama ke berkas .bak bertanda waktu di folder cadangan. Berkas .bak itu bisa dipakai untuk kembali ke basis data lama.',
          'The backup file is validated before use. The old database is moved to a timestamped .bak file in the backup folder, so you can still roll back.'
        )}
      </p>
    </section>

    <section class="v3-card v3-card--pad vw-stack" aria-labelledby="bk-v2-title">
      <h2 class="v3-sectitle" id="bk-v2-title">{t('Migrasi dari Bendahara v2', 'Migrate from Bendahara v2')}</h2>
      <p class="v3-hint">
        {t(
          'Gunakan CLI untuk mengimpor seluruh data Bendahara v2 ke ruang baru di akun yang sudah terdaftar. Impor ini tidak menyertakan foto struk.',
          'Import all Bendahara v2 data into a NEW space under an existing account via the CLI. Receipt photos are not imported.'
        )}
      </p>
      <div class="bk-codewrap">
        <pre class="bk-code" aria-label={t('Perintah impor Bendahara v2', 'Bendahara v2 import command')}><code>{V2_IMPORT_COMMAND}</code></pre>
        <Button variant="secondary" size="sm" icon="copy" onclick={() => void copyCommand(V2_IMPORT_COMMAND, 'v2')}>
          {copied === 'v2' ? t('Disalin', 'Copied') : t('Salin', 'Copy')}
        </Button>
      </div>
      <p class="v3-note">
        {t(
          'Jalankan perintah dari folder utama repositori. Setiap kali perintah berjalan, Bendahara membuat ruang baru. Menjalankan perintah lagi akan menggandakan data. Opsi: --mode couple|personal|business (bawaan: couple), --name "Nama Ruang", dan --dry-run untuk uji coba tanpa menyimpan data.',
          'Run from the repository root. Every run creates a new space; running it again duplicates data. Options: --mode couple|personal|business (default couple), --name "Space name", --dry-run to test without writing.'
        )}
      </p>
      <div class="v3-actions">
        <Button variant="secondary" icon="document" href={base + '/impor'}>{t('Buka halaman Impor', 'Open Import page')}</Button>
      </div>
    </section>
  {/if}
</div>

<style>
  .bk-steps {
    margin: 0;
    padding-left: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    font-size: var(--text-sm-size);
    line-height: 1.5;
    color: var(--color-text);
  }
  .bk-codewrap {
    display: flex;
    align-items: flex-start;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin-top: var(--space-2);
    min-width: 0;
  }
  .bk-code {
    flex: 1 1 260px;
    min-width: 0;
    margin: 0;
    padding: var(--space-3);
    overflow-x: auto;
    background: var(--color-surface-sunken);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    font-family: var(--font-mono);
    font-size: 0.8125rem;
    line-height: 1.5;
    color: var(--color-text);
    white-space: pre;
  }
  .bk-code:focus-visible {
    outline: var(--focus-width) solid var(--color-focus-ring);
    outline-offset: var(--focus-offset);
  }
</style>
