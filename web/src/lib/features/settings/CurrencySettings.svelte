<script lang="ts">
  import { onMount } from 'svelte';
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { ui, toast } from '$lib/stores/ui.svelte';
  import {
    RATES_PROVIDER_FALLBACK, fetchRatesNow, getRatesProvider, refreshRatesProvider, setManualRate,
    setRatesProvider, type RatesProviderState
  } from '$lib/sync/rates';
  import { ApiError } from '$lib/api/client';
  import { CURRENCIES } from '$domain/currency.js';
  import { formatDate, daysBetween, relativeTime } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  const codes = $derived(ledger.setting<string[]>('currencies').filter((c) => c !== 'IDR'));
  const latest = $derived(
    codes.map((c) => {
      const rows = ledger.rates.filter((r) => r.code === c).sort((a, b) => (a.date < b.date ? 1 : a.date === b.date && a.source === 'manual' ? -1 : 1));
      return { code: c, row: rows[0] };
    })
  );
  let open = $state(false);
  let code = $state('USD');
  let rateText = $state('');
  let busy = $state(false);
  let refreshing = $state(false);

  // Rate source (Pengaturan > Mata uang): server selection cached on the device, so it renders offline.
  let provider = $state<RatesProviderState | null>(null);
  // Bank Indonesia (JISDOR) is the server default, so the select starts on a real option.
  let providerId = $state('bi');
  let savingProvider = $state(false);

  /** Active provider, falling back to the built-in list before the first server answer. */
  const active = $derived.by<RatesProviderState | null>(() => {
    if (provider) return provider;
    const f = RATES_PROVIDER_FALLBACK.find((o) => o.id === (providerId || 'bi'));
    return f ? { provider: f.id, name: f.name, host: f.host, auto: f.auto, options: RATES_PROVIDER_FALLBACK, last_fetch: null } : null;
  });
  const isAuto = $derived(active ? active.auto : true);

  const providerOptions = $derived(
    (active?.options?.length ? active.options : RATES_PROVIDER_FALLBACK).map((o) => ({
      value: o.id,
      label: o.auto ? o.name + (o.host ? ' · ' + o.host : '') : o.name + ' (' + t('isi sendiri', 'manual') + ')'
    }))
  );

  // "Kurs USD/IDR: Bank Indonesia (JISDOR 11 Des 2026) · mata uang lain: ExchangeRate-API" /
  // "Kurs dari open.er-api.com · diambil 2 jam lalu" / manual mode explanation.
  const sourceLine = $derived.by(() => {
    const a = active;
    if (!a) return t('Sumber kurs belum diketahui.', 'Exchange rate source is not known yet.');
    if (!a.auto) return t('Sumber kurs: manual. Isi sendiri kurs yang ingin digunakan. Bendahara tidak mengambil kurs secara otomatis.', 'Exchange rate source: manual — no automatic fetch, rates are entered by hand.');
    const where = a.host ?? a.name;
    const when = a.last_fetch?.at ? relativeTime(a.last_fetch.at) : t('belum pernah', 'never');
    if (a.provider === 'bi') {
      const jisdor = a.last_fetch?.bi_date ? 'JISDOR ' + formatDate(a.last_fetch.bi_date) : 'JISDOR';
      if (a.last_fetch?.fallback) {
        const fallbackHost = a.last_fetch?.supplement_host ?? where;
        return t('Bank Indonesia tidak bisa dihubungi. Sumber kurs cadangan: ', 'Bank Indonesia is unreachable · rates from ') + fallbackHost + t('. Pengambilan terakhir: ', ' (fallback) · fetched ') + when + t('.', '');
      }
      return t('Kurs USD/IDR: Bank Indonesia (', 'USD/IDR rate: Bank Indonesia (') + jisdor + ')' +
        (a.last_fetch?.supplement === false
          ? t('. Gagal mengambil kurs cadangan untuk mata uang lain', ' · other-currency fallback failed')
          : t('. Sumber kurs mata uang lain: ', ' · other currencies: ') + (a.last_fetch?.supplement_host ?? where)) +
        t('. Pengambilan terakhir: ', ' · fetched ') + when + t('.', '');
    }
    return t('Sumber kurs: ', 'Rates from ') + where + t('. Pengambilan terakhir: ', ' · fetched ') + when + t('.', '');
  });

  onMount(() => {
    void loadProvider();
  });

  async function loadProvider() {
    provider = await getRatesProvider();
    providerId = provider?.provider ?? 'bi';
    if (!ui.online) return;
    try {
      provider = await refreshRatesProvider();
      providerId = provider.provider;
    } catch {
      /* keep the cached view; the caption says what we last knew */
    }
  }

  async function onProviderChange(e: Event) {
    const next = (e.currentTarget as HTMLSelectElement).value;
    const prev = provider?.provider ?? providerId;
    if (!next || next === prev) return;
    savingProvider = true;
    try {
      provider = await setRatesProvider(next);
      providerId = provider.provider;
      toast(provider.auto ? t('Sumber kurs: ', 'Rate source: ') + provider.name : t('Sumber kurs diatur ke Manual', 'Rate source set to manual'), { tone: 'success' });
    } catch (e2) {
      providerId = prev; // put the select back where it was
      toast(e2 instanceof ApiError ? e2.message : t('Gagal mengubah sumber kurs.', 'Could not change the rate source.'), { tone: 'error' });
    } finally {
      savingProvider = false;
    }
  }

  const options = $derived((codes.length ? codes : CURRENCIES.map((c: { code: string }) => c.code).filter((c: string) => c !== 'IDR')).map((c: string) => ({ value: c, label: c })));
  const fmt = (n: number) => 'Rp ' + n.toLocaleString('id-ID', { maximumFractionDigits: 4 });

  async function saveRate() {
    const n = Number(rateText.trim().replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) return toast(t('Kurs harus lebih dari 0.', 'Rate must be greater than 0.'), { tone: 'error' });
    busy = true;
    try {
      await setManualRate(session.today, code, n);
      open = false;
      toast(t('Kurs hari ini diubah', "Today's rate updated"), { tone: 'success' });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Gagal mengubah kurs.', 'Could not change the rate.'), { tone: 'error' });
    } finally {
      busy = false;
    }
  }
  async function refresh() {
    refreshing = true;
    try {
      await fetchRatesNow();
      await loadProvider();
      toast(t('Kurs diperbarui', 'Rates updated'), { tone: 'success' });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t('Gagal memperbarui kurs.', 'Could not refresh rates.'), { tone: 'error' });
    } finally {
      refreshing = false;
    }
  }
</script>

<div class="bd-card">
  <div class="bd-item" style="cursor:default"><span class="bd-item__body"><span class="bd-item__title">{t('Mata uang dasar', 'Base currency')}</span></span><span class="bd-item__value">IDR</span></div>
  {#each latest as l (l.code)}
    <div class="bd-item" style="cursor:default" data-testid="rate-row">
      <span class="bd-item__body">
        <span class="bd-item__title">{l.code}</span>
        <span class="bd-item__sub">{l.row ? formatDate(l.row.date) + ' · ' + (l.row.source === 'manual' ? t('manual', 'manual') : t('otomatis', 'automatic')) : t('belum ada kurs', 'no rate yet')}</span>
      </span>
      {#if l.row}
        <span class="bd-item__value bd-amount">{fmt(l.row.rate)}</span>
        {#if daysBetween(l.row.date, session.today) > 7}<Badge tone="warning">{t('kurs ', 'rate from ')}{daysBetween(l.row.date, session.today)} {t('hari lalu', 'days ago')}</Badge>{/if}
      {/if}
    </div>
  {/each}
  {#if !latest.length}<p class="bd-muted" style="padding:var(--space-4)">{t('Belum ada dompet atau transaksi dalam mata uang asing.', 'No accounts or transactions in foreign currency yet.')}</p>{/if}
  <div class="bd-item" style="cursor:default;gap:var(--space-2);flex-wrap:wrap">
    <Button variant="secondary" size="sm" disabled={!ui.online} onclick={() => { rateText = ''; open = true; }}>{t('Ubah kurs hari ini', "Change today's rate")}</Button>
    <Button variant="ghost" size="sm" disabled={!ui.online || !isAuto} loading={refreshing} onclick={refresh}>{t('Perbarui kurs', 'Refresh rates')}</Button>
  </div>
</div>

<p class="bd-caption" data-testid="rate-source" style="margin-top:var(--space-2)">
  {sourceLine}
  {#if active?.last_fetch && active.last_fetch.ok === false}<Badge tone="warning">{t('Pengambilan kurs terakhir gagal', 'last fetch failed')}</Badge>{/if}
  {#if active?.provider === 'bi' && active.last_fetch?.fallback}<Badge tone="warning">{t('Menggunakan sumber kurs cadangan', 'using fallback')}</Badge>{/if}
  {#if active?.provider === 'bi' && active.last_fetch?.supplement === false}<Badge tone="warning">{t('Kurs mata uang lain tidak diperbarui', 'other currencies not updated')}</Badge>{/if}
  {#if !ui.online} {t('Sambungkan ke server untuk mengubah sumber kurs.', 'A connection is needed to change the rate source.')}{/if}
</p>

<div class="bd-card bd-card--pad bd-page" style="gap:var(--space-2);margin-top:var(--space-3)">
  <Select
    label={t('Sumber kurs', 'Automatic rate source')}
    bind:value={providerId}
    options={providerOptions}
    disabled={!ui.online || savingProvider}
    onchange={onProviderChange}
    help={t('Bendahara mengambil kurs otomatis dari sumber yang dipilih 1 kali sehari. Pilih Manual untuk mengisi kurs sendiri tanpa pengambilan otomatis.', 'Automatic rates are fetched once a day from the selected source. Choose Manual to enter rates yourself without automatic fetching.')}
  />
</div>

<Sheet bind:open title={t('Ubah kurs hari ini', "Change today's rate")}>
  <div class="bd-page" style="gap:var(--space-4)">
    <Select label={t('Mata uang', 'Currency')} bind:value={code} {options} />
    <MoneyInput label={t('Rupiah per 1 ' + code, 'Rupiah per 1 ' + code)} bind:value={rateText} decimals={4} placeholder="16.250,5" help={t('Kurs ini dipakai untuk transaksi baru hari ini.', 'This rate is used for new transactions today.')} />
  </div>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (open = false)}>{t('Batal', 'Cancel')}</Button>
    <span class="bd-spacer"></span>
    <Button variant="primary" loading={busy} onclick={saveRate}>{t('Simpan', 'Save')}</Button>
  {/snippet}
</Sheet>
