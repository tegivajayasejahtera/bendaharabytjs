<script lang="ts">
  import { base } from '$app/paths';
  import '$lib/features/v3-modes/modes.css';
  import '$lib/features/v3-wealth/wealth.css';
  import { goto } from '$app/navigation';
  import { pageTitle } from '$lib/i18n/strings';
  import { formatMoney } from '$lib/i18n/format';
  import { addTx } from '$lib/actions/tx';
  import { ensureTag } from '$lib/actions/tag';
  import { toast } from '$lib/stores/ui.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import { previewImport, type ImportPreview, type ImportRow } from '$lib/features/v3-wealth/api';
  import { baseCur, errorText, formatBytesShort } from '$lib/features/v3-wealth/shared';
  import { t } from '$lib/i18n/lang.svelte';

  const cur = $derived(baseCur());

  let fileInput: HTMLInputElement | undefined = $state();
  let fileName = $state('');
  let fileSize = $state(0);
  let previewing = $state(false);
  let previewError = $state('');
  let preview = $state<ImportPreview | null>(null);
  let importing = $state(false);
  let progress = $state({ done: 0, total: 0 });
  let importedRows = $state<Set<number>>(new Set());
  let importedCount = $state(0);
  let importFailures = $state<{ row: number; error: string }[]>([]);
  let importError = $state('');

  const pendingRows = $derived((preview?.rows ?? []).filter((r) => r.valid && !importedRows.has(r.row)));
  const rows = $derived(preview?.rows ?? []);

  function resetPreview() {
    preview = null;
    previewError = '';
    importError = '';
    importFailures = [];
    importedRows = new Set();
    importedCount = 0;
    progress = { done: 0, total: 0 };
  }

  function pickFile() {
    if (previewing || importing) return;
    fileInput?.click();
  }

  async function onFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f || importing) return;
    fileName = f.name;
    fileSize = f.size;
    resetPreview();
    if (f.size > 5 * 1024 * 1024) {
      previewError = t('Pilih berkas berukuran maksimal 5 MB.', 'File size is at most 5 MB.');
      return;
    }
    const lower = f.name.toLowerCase();
    if (!lower.endsWith('.csv') && !lower.endsWith('.xlsx')) {
      previewError = t('Pilih berkas .csv atau .xlsx.', 'File format must be .csv or .xlsx.');
      return;
    }
    previewing = true;
    try {
      preview = await previewImport(f);
    } catch (e) {
      previewError = errorText(e, t('Pratinjau impor gagal. Periksa format berkas.', 'Import preview failed. Check the file format.'));
    } finally {
      previewing = false;
    }
  }

  async function confirmImport() {
    if (importing || !preview) return;
    const list = preview.rows.filter((r) => r.valid && !importedRows.has(r.row));
    if (!list.length) return;
    importing = true;
    importError = '';
    importFailures = [];
    const total = list.length;
    progress = { done: 0, total };
    const doneRows = new Set(importedRows);
    const failures: { row: number; error: string }[] = [];
    let okCount = 0;
    let done = 0;
    for (const r of list) {
      try {
        if (r.date == null || !r.kind || r.amount == null || !r.account_id) {
          throw new Error(t('Data baris belum lengkap.', 'The row data is incomplete.'));
        }
        const tagIds: string[] = [];
        for (const raw of r.tags ?? []) {
          const clean = String(raw).trim();
          if (!clean) continue;
          const tag = await ensureTag(clean);
          if (tag?.id) tagIds.push(tag.id);
        }
        await addTx({
          kind: r.kind,
          date: r.date,
          account_id: r.account_id,
          category_id: r.category_id ?? undefined,
          amount: r.amount,
          note: r.note ?? '',
          tag_ids: tagIds
        });
        okCount += 1;
        doneRows.add(r.row);
      } catch (e) {
        failures.push({ row: r.row, error: errorText(e, t('Transaksi gagal disimpan.', 'Transaction could not be saved.')) });
      }
      done += 1;
      progress = { done, total };
    }
    importedRows = doneRows;
    importedCount = okCount;
    importFailures = failures;
    importing = false;
    if (failures.length === 0 && okCount > 0) {
      toast(t(okCount + ' transaksi diimpor.', okCount + ' transactions imported successfully.'), { tone: 'success' });
      await goto(base + '/riwayat');
    } else if (failures.length > 0) {
      toast(t(okCount + ' transaksi diimpor. ' + failures.length + ' gagal.', okCount + ' transactions imported, ' + failures.length + ' failed.'), { tone: okCount > 0 ? 'warning' : 'error' });
    }
  }

  function kindText(kind: string | null): string {
    return kind === 'income' ? t('Pemasukan', 'Income') : kind === 'expense' ? t('Pengeluaran', 'Expense') : '—';
  }

  function cellValue(r: ImportRow, key: 'date' | 'amount' | 'account' | 'category' | 'note'): string {
    if (key === 'date') return r.date ?? '—';
    if (key === 'amount') return r.amount != null ? formatMoney(r.amount, cur) : '—';
    if (key === 'account') return r.account_name || r.account || '—';
    if (key === 'category') return r.category_name || r.category || '—';
    return r.note || '—';
  }
</script>

<svelte:head><title>{pageTitle(t('Impor Data', 'Import Data'))}</title></svelte:head>

<div class="bd-page vw-page">
  <div class="v3-stack">
    <div class="vw-sechead">
      <div>
        <h1 class="bd-section-title">{t('Impor transaksi dari Excel atau CSV', 'Import transactions from Excel/CSV')}</h1>
        <p class="v3-hint">{t('Unduh templat. Isi satu baris untuk tiap transaksi. Unggah berkas untuk melihat pratinjau sebelum menyimpan.', 'Download the template, fill one row per transaction, then upload it for preview before saving.')}</p>
      </div>
      <div class="v3-actions">
        <a class="bd-btn bd-btn--secondary" href={base + '/api/import/template?format=csv'} download="bendahara-import-template.csv">
          <Icon name="download" size="sm" /> {t('Templat CSV', 'CSV template')}
        </a>
        <a class="bd-btn bd-btn--secondary" href={base + '/api/import/template?format=xlsx'} download="bendahara-import-template.xlsx">
          <Icon name="download" size="sm" /> {t('Templat Excel', 'Excel template')}
        </a>
      </div>
    </div>

    <section class="v3-card v3-card--pad vw-stack" aria-label={t('Unggah berkas impor', 'Upload import file')}>
      <div class="vw-dropzone">
        <div class="vw-sechead">
          <div class="v3-stack" style="gap:2px">
            <span class="v3-li__title">{t('Berkas untuk diimpor', 'File to import')}</span>
            <span class="v3-hint">{t('Gunakan berkas .csv atau .xlsx dengan ukuran maksimal 5 MB dan maksimal 1000 baris. Data belum tersimpan sampai kamu memilih Impor.', '.csv or .xlsx format, at most 5 MB and 1000 rows. No data is saved until you press the import button.')}</span>
          </div>
          <Button variant="primary" icon="paperclip" loading={previewing} disabled={previewing || importing} onclick={pickFile}>
            {previewing ? t('Membaca berkas…', 'Reading file…') : fileName ? t('Pilih berkas lain', 'Choose another file') : t('Pilih berkas', 'Choose file')}
          </Button>
        </div>
        <input bind:this={fileInput} type="file" accept=".csv,.xlsx" hidden disabled={previewing || importing} onchange={onFileChange} aria-label={t('Pilih berkas CSV atau Excel', 'Choose a CSV or Excel file')} />
        {#if fileName}
          <div class="v3-row">
            <Icon name="document" size="sm" />
            <span class="v3-li__title">{fileName}</span>
            <span class="v3-note">{formatBytesShort(fileSize)}</span>
            {#if preview}
              <Badge tone="accent">{t('Pratinjau siap', 'Preview ready')}</Badge>
            {/if}
          </div>
        {/if}
        {#if previewing}
          <div class="v3-row"><Spinner label={t('Membaca berkas', 'Reading file')} /><span class="v3-hint">{t('Membaca dan memeriksa baris berkas…', 'Reading and checking file rows…')}</span></div>
        {/if}
        {#if previewError}
          <Alert tone="error" title={t('Berkas tidak dapat diproses', 'File could not be processed')}>{previewError}</Alert>
        {/if}
      </div>

      <div class="v3-stack">
        <h2 class="v3-sectitle v3-sectitle--sm">{t('Kolom templat', 'Template columns')}</h2>
        <dl class="vw-colguide">
          <dt>date</dt><dd>{t('Gunakan format tanggal YYYY-MM-DD. Contoh: 2026-01-15.', 'Transaction date in YYYY-MM-DD format, e.g. 2026-01-15.')}</dd>
          <dt>kind</dt><dd>{t('Jenis transaksi: expense (pengeluaran) atau income (pemasukan).', 'Transaction type: expense or income.')}</dd>
          <dt>amount</dt><dd>{t('Tulis nominal rupiah sebagai bilangan bulat tanpa titik atau koma. Contoh: 25000.', 'Rupiah amount as a whole number without dots or commas, e.g. 25000.')}</dd>
          <dt>account</dt><dd>{t('Nama dompet yang sudah ada. Kosongkan untuk memakai dompet default.', 'Name of an existing wallet. Leave blank to use the default wallet.')}</dd>
          <dt>category</dt><dd>{t('Tulis nama kategori yang sesuai dengan jenis transaksi. Kosongkan untuk memakai kategori Lain-lain.', 'Category name matching the transaction type. Leave blank for the Other category.')}</dd>
          <dt>note</dt><dd>{t('Catatan bebas, maksimal 500 karakter.', 'Free-form note, at most 500 characters.')}</dd>
          <dt>tags</dt><dd>{t('Pisahkan nama tag dengan | atau ;. Contoh: harian|kantor. Aplikasi membuat tag baru secara otomatis.', 'Tag names separated by | or ;, e.g. daily|office. New tags are created automatically.')}</dd>
        </dl>
        <p class="v3-note">{t('Aplikasi hanya mengimpor baris yang valid. Transaksi yang menunggu persetujuan atau ditolak tidak masuk ke saldo dan laporan. Di ruang Bisnis yang memakai persetujuan, transaksi tetap mengikuti aturan persetujuan setelah diimpor.', 'Only valid rows are imported. Invalid rows are skipped. Transactions pending or rejected are not imported into balances and reports; in a Business space that uses approval, transactions still follow the approval flow after import.')}</p>
      </div>
    </section>

    <section class="v3-card v3-card--pad vw-stack" aria-labelledby="impor-v2-title">
      <div class="v3-sechead">
        <h2 class="v3-sectitle" id="impor-v2-title">{t('Migrasi dari Bendahara v2', 'Migrating from Bendahara v2')}</h2>
        <a class="bd-link" href={base + '/cadangan'}>{t('Buka Cadangan & admin', 'Open Backup & admin')}</a>
      </div>
      <p class="v3-hint">
        {t(
          'Impor seluruh data Bendahara v2 lewat CLI di server. Setiap kali dijalankan, perintah ini membuat ruang baru di akun pemilik. Foto struk tidak ikut diimpor.',
          'Import all Bendahara v2 data through the server CLI. Each run creates a NEW space under the owner account; receipt photos are not imported.'
        )}
      </p>
      <pre class="imp-v2__code" aria-label={t('Perintah impor Bendahara v2', 'Bendahara v2 import command')}><code>{'node server/src/import/v2-cli.js <v2.db> <email> [--mode couple] [--dry-run]'}</code></pre>
      <p class="v3-note">
        {t(
          'Jalankan perintah dari folder utama repositori. Gunakan --dry-run terlebih dahulu untuk melihat ringkasan tanpa menulis data. Opsi --mode menerima couple, personal, atau business. Gunakan --name untuk menentukan nama ruang baru.',
          'Run from the repository root. Use --dry-run first to preview the summary without writing data. --mode options: couple, personal, or business; --name for the new space name.'
        )}
      </p>
    </section>
  </div>

  {#if preview}
    {@const s = preview.summary}
    <section class="v3-card v3-card--pad vw-stack" aria-label={t('Pratinjau impor', 'Import preview')}>
      <div class="vw-sechead">
        <h2 class="v3-sectitle">{t('Pratinjau ', 'Preview ')}{fileName ? '"' + fileName + '"' : t('impor', 'import')}</h2>
        <div class="v3-row">
          <Badge tone="neutral">{t(s.total + ' baris', s.total + ' rows')}</Badge>
          <Badge tone="success">{s.valid} {t('valid', 'valid')}</Badge>
          {#if s.invalid > 0}<Badge tone="error">{s.invalid} {t('tidak valid', 'invalid')}</Badge>{/if}
          {#if importedCount > 0}<Badge tone="accent">{importedCount} {t('sudah diimpor', 'imported')}</Badge>{/if}
        </div>
      </div>

      {#if importError}
        <Alert tone="error" title={t('Impor gagal', 'Import failed')}>{importError}</Alert>
      {/if}
      {#if importFailures.length > 0}
        <Alert tone="error" title={t(importFailures.length + ' transaksi gagal disimpan', importFailures.length + ' transactions failed to save')}>
          {importFailures.slice(0, 8).map((f) => t('Baris ' + f.row + ': ' + f.error, 'Row ' + f.row + ': ' + f.error)).join(' · ')}{importFailures.length > 8 ? ' · ' + t('dan ' + (importFailures.length - 8) + ' lainnya', 'and ' + (importFailures.length - 8) + ' more') : ''}
        </Alert>
      {/if}
      {#if importing}
        <div class="vw-progress" role="status" aria-live="polite">
          <span>{t('Mengimpor ', 'Importing ')}{progress.done} {t('dari', 'of')} {progress.total} {t('transaksi…', 'transactions…')}</span>
          <div class="vw-alloc__track"><span class="vw-alloc__fill" style={'width:' + (progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0) + '%'}></span></div>
        </div>
      {/if}

      {#if rows.length === 0}
        <p class="v3-quiet">{t('Berkas tidak memiliki baris data.', 'The file has no data rows.')}</p>
      {:else}
        <div class="bd-table-wrap">
          <table class="bd-table vw-table">
            <caption class="bd-visually-hidden">{t('Pratinjau baris impor', 'Import row preview')}</caption>
            <thead>
              <tr>
                <th scope="col" class="bd-num">{t('Baris', 'Row')}</th>
                <th scope="col">{t('Tanggal', 'Date')}</th>
                <th scope="col">{t('Jenis', 'Type')}</th>
                <th scope="col" class="bd-num">{t('Nominal', 'Amount')}</th>
                <th scope="col">{t('Dompet', 'Wallet')}</th>
                <th scope="col">{t('Kategori', 'Category')}</th>
                <th scope="col">{t('Catatan', 'Note')}</th>
                <th scope="col">{t('Status', 'Status')}</th>
              </tr>
            </thead>
            <tbody>
              {#each rows as r (r.row)}
                <tr class:vw-row-invalid={!r.valid}>
                  <td class="bd-num">{r.row}</td>
                  <td>{cellValue(r, 'date')}</td>
                  <td>{kindText(r.kind)}</td>
                  <td class="bd-num">{cellValue(r, 'amount')}</td>
                  <td>{cellValue(r, 'account')}</td>
                  <td>{cellValue(r, 'category')}</td>
                  <td>
                    {cellValue(r, 'note')}
                    {#if r.tags?.length}
                      <span class="vw-tags">{#each r.tags as tag (tag)}<Badge tone="neutral">#{tag}</Badge>{/each}</span>
                    {/if}
                  </td>
                  <td>
                    {#if importedRows.has(r.row)}
                      <Badge tone="success">{t('Sudah diimpor', 'Imported')}</Badge>
                    {:else if r.valid}
                      <Badge tone="success">{t('Siap', 'Ready')}</Badge>
                    {:else}
                      <Badge tone="error">{t('Tidak valid', 'Invalid')}</Badge>
                      {#if r.error}<span class="vw-importerr">{r.error}</span>{/if}
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}

      <div class="vw-sechead">
        <p class="v3-hint">
          {#if pendingRows.length > 0}
            {t(pendingRows.length + ' transaksi valid siap diimpor ke ruang aktif.', pendingRows.length + ' valid transactions are ready to import into the active space.')}
          {:else if importedCount > 0}
            {t('Semua baris valid sudah diimpor.', 'All valid rows have been imported.')}
          {:else}
            {t('Tidak ada baris valid untuk diimpor. Perbaiki berkas. Lalu unggah kembali.', 'No valid rows to import. Fix the file and upload it again.')}
          {/if}
        </p>
        <div class="v3-actions">
          {#if importFailures.length > 0 && pendingRows.length > 0}
            <span class="v3-note">{t('Pilih Impor lagi untuk mencoba baris yang gagal.', 'Click import again to retry the failed rows.')}</span>
          {/if}
          <Button variant="primary" icon="check" loading={importing} disabled={importing || pendingRows.length === 0} onclick={confirmImport}>
            {importing ? t('Mengimpor…', 'Importing…') : t('Impor ' + pendingRows.length + ' transaksi', 'Import ' + pendingRows.length + ' transactions')}
          </Button>
        </div>
      </div>
    </section>
  {/if}
</div>

<style>
  .imp-v2__code {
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
  .imp-v2__code:focus-visible {
    outline: var(--focus-width) solid var(--color-focus-ring);
    outline-offset: var(--focus-offset);
  }
</style>
