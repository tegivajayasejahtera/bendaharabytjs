<script lang="ts">
  import { base } from '$app/paths';
  import Button from '$lib/ui/Button.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { formatDate } from '$lib/i18n/format';
  import { exportRange, exportUrl, type ExportPeriod } from './range';
  import { EXPORT_MODULES, MODULE_LABELS, allModulesExportUrl, isExportModule, moduleExportUrl } from './modules';
  import { t } from '$lib/i18n/lang.svelte';

  let period = $state<ExportPeriod>('month');
  let from = $state('');
  let to = $state('');
  let moduleId = $state('transactions');
  const PERIODS = $derived<{ id: ExportPeriod; label: string }[]>([
    { id: 'month', label: t('Bulan ini', 'This month') },
    { id: 'year', label: t('Tahun ini', 'This year') },
    { id: 'all', label: t('Semua', 'All') },
    { id: 'range', label: t('Rentang…', 'Range…') }
  ]);
  const range = $derived(exportRange(period, session.today, from, to));
  const count = $derived(ledger.transactions.filter((t) => (!range.from || t.date >= range.from) && (!range.to || t.date <= range.to)).length);
  const bad = $derived(period === 'range' && (!from || !to || from > to));
  const offline = $derived(!ui.online);
  const csv = $derived(base + exportUrl('csv', range));
  const xlsx = $derived(base + exportUrl('xlsx', range));
  const allXlsx = $derived(base + allModulesExportUrl(range));
  const mod = $derived(isExportModule(moduleId) ? moduleId : 'transactions');
  const moduleOptions = $derived(EXPORT_MODULES.map((id) => ({ value: id, label: t(MODULE_LABELS[id].id, MODULE_LABELS[id].en) })));
  const moduleCsv = $derived(base + moduleExportUrl('csv', mod, range));
  const moduleXlsx = $derived(base + moduleExportUrl('xlsx', mod, range));
  const moduleBad = $derived(bad && mod === 'transactions');
</script>

<div class="bd-page">
  <section aria-label={t('Periode', 'Period')}>
    <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Periode', 'Period')}</h2>
    <div class="bd-chips" role="group" aria-label={t('Periode ekspor', 'Export period')} style="flex-wrap:wrap">
      {#each PERIODS as p (p.id)}<button type="button" class="bd-chip" aria-pressed={period === p.id} onclick={() => (period = p.id)}>{p.label}</button>{/each}
    </div>
    {#if period === 'range'}
      <div class="ex__range">
        <Input type="date" bind:value={from} label={t('Dari', 'From')} max={to || undefined} />
        <Input type="date" bind:value={to} label={t('Sampai', 'To')} min={from || undefined} error={from && to && from > to ? t('Tanggal akhir tidak boleh lebih awal dari tanggal awal.', 'The end date must be after the start date.') : ''} />
      </div>
    {/if}
    <p class="bd-caption bd-num" style="margin:var(--space-2) 0 0">
      {range.from ? formatDate(range.from) : t('Awal', 'Start')} {t('sampai', 'to')} {range.to ? formatDate(range.to) : t('sekarang', 'now')} · {count} {t('transaksi di perangkat ini', 'transactions on this device')}
    </p>
  </section>

  {#if offline}<Alert tone="info">{t('Sambungkan ke server untuk mengunduh data.', 'Connection required.')}</Alert>{/if}

  <section aria-label={t('Unduh transaksi', 'Download transactions')} class="ex__btns">
    <h2 class="bd-section-title">{t('Unduh transaksi', 'Download transactions')}</h2>
    <Button icon="download" block disabled={offline || bad} href={csv} download data-testid="export-csv">{t('Unduh CSV', 'Download CSV')}</Button>
    <Button icon="download" block disabled={offline || bad} href={xlsx} download data-testid="export-xlsx">{t('Unduh Excel', 'Download Excel')}</Button>
    <span class="bd-help">{t('Berkas berisi semua transaksi dalam periode yang dipilih. Setiap transaksi menyertakan dompet, kategori, tag, dan jumlah struk.', 'Contains every transaction in the period, with account, category, tags, and receipt count.')}</span>
  </section>

  <section aria-label={t('Semua modul', 'All modules')} class="ex__btns">
    <h2 class="bd-section-title">{t('Cadangan ruang (semua modul)', 'Full space backup (all modules)')}</h2>
    <Button icon="download" block disabled={offline || bad} href={allXlsx} download data-testid="export-all">{t('Unduh semua modul (XLSX)', 'Download all modules (XLSX)')}</Button>
    <span class="bd-help">
      {t(
        'Satu berkas Excel berisi seluruh modul berikut dari ruang aktif: transaksi, dompet, kategori, anggaran, tag, anggota, aset, investasi, transaksi investasi, DCA, jadwal, jurnal, info, simulasi, dan pengaturan. Pilihan periode hanya berlaku untuk lembar Transaksi. Untuk mengunduh data kurs, gunakan Ekspor per modul.',
        'One workbook with every module of the active space: transactions, wallets, categories, budgets, tags, members, assets, investments, investment trades, DCA, schedule, journal, info, simulations, and settings. The period filter above only applies to the transactions sheet. Exchange rates are available through per-module export.'
      )}
    </span>
  </section>

  <section aria-label={t('Ekspor per modul', 'Per-module export')} class="ex__module">
    <h2 class="bd-section-title">{t('Ekspor per modul', 'Per-module export')}</h2>
    <Select label={t('Modul data', 'Data module')} bind:value={moduleId} options={moduleOptions} />
    <span class="bd-help">
      {#if mod === 'transactions'}
        {t('Pilihan periode berlaku untuk modul Transaksi.', 'The period filter above applies to the Transactions module.')}
      {:else}
        {t('Berkas berisi seluruh data modul ini dari ruang aktif. Pilihan periode hanya berlaku untuk modul Transaksi.', 'This module exports all data in the active space; the period filter only applies to Transactions.')}
      {/if}
    </span>
    <div class="ex__modulebtns">
      <Button icon="download" block disabled={offline || moduleBad} href={moduleCsv} download data-testid="export-module-csv">{t('Unduh CSV modul', 'Download module CSV')}</Button>
      <Button icon="download" block disabled={offline || moduleBad} href={moduleXlsx} download data-testid="export-module-xlsx">{t('Unduh Excel modul', 'Download module Excel')}</Button>
    </div>
    <span class="bd-help">{t('Berkas hanya berisi data ruang aktif yang boleh dilihat anggota. Nama berkas memuat nama modul dan tanggal.', 'Only active-space data is exported, filtered by member visibility. File names use the module name and date.')}</span>
  </section>

  <section aria-label={t('Cadangan & admin', 'Backup & admin')} class="ex__btns">
    <h2 class="bd-section-title">{t('Cadangan & admin', 'Backup & admin')}</h2>
    <Button icon="archive" block href={base + '/cadangan'} data-testid="export-backup-link">{t('Buka Cadangan & admin', 'Open Backup & admin')}</Button>
    <span class="bd-help">{t('Unduh cadangan basis data (.db), pulihkan basis data, atau lihat cara migrasi dari Bendahara v2. Hanya admin server yang bisa mengunduh cadangan basis data.', 'Database backup (.db), restore, and Bendahara v2 migration. Database backup is limited to the instance admin.')}</span>
  </section>
</div>

<style>
  .ex__range {
    display: grid;
    gap: var(--space-3);
    margin-top: var(--space-3);
  }
  .ex__btns {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .ex__module {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .ex__modulebtns {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: var(--space-2);
  }
</style>
