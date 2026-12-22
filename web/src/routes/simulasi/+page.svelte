<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import { onMount } from 'svelte';
  import { pageTitle } from '$lib/i18n/strings';
  import { toast } from '$lib/stores/ui.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Sheet from '$lib/ui/Sheet.svelte';
  import Input from '$lib/ui/Input.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import {
    getSimulations, createSimulation, updateSimulation, deleteSimulation, simTotals,
    type SimulationItem, type SimulationInput
  } from '$lib/features/v3-modes/api';
  import { baseCur, money, moneyField, parseMoneyField, errorText } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  let items = $state<SimulationItem[]>([]);
  let loading = $state(true);
  let loadError = $state('');

  const cur = $derived(baseCur());

  async function load() {
    loading = true;
    loadError = '';
    try {
      items = await getSimulations();
    } catch (e) {
      loadError = errorText(e, t('Simulasi tidak dapat dimuat.', 'Simulation could not be loaded.'));
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();
  });

  function totalsOf(it: SimulationItem) {
    return simTotals(it);
  }

  // ------------------------------------------------------------- form

  let sheetOpen = $state(false);
  let editing = $state<SimulationItem | null>(null);
  let saving = $state(false);
  let formError = $state('');
  let title = $state('');
  let monthsText = $state('12');
  let labelA = $state('');
  let upfrontA = $state('');
  let monthlyA = $state('');
  let labelB = $state('');
  let upfrontB = $state('');
  let monthlyB = $state('');
  let errors = $state<{ title?: string; months?: string; labelA?: string; labelB?: string; amountA?: string; amountB?: string }>({});

  function parseMonths(text: string): number | null {
    const digits = String(text ?? '').replace(/[^0-9]/g, '');
    if (!digits) return null;
    const n = Number(digits);
    return Number.isSafeInteger(n) && n >= 1 && n <= 600 ? n : null;
  }

  const preview = $derived.by(() => {
    const months = parseMonths(monthsText) ?? 0;
    const n = (t: string) => parseMoneyField(t, cur) ?? 0;
    const aUpfront = n(upfrontA);
    const aMonthly = n(monthlyA);
    const bUpfront = n(upfrontB);
    const bMonthly = n(monthlyB);
    const t = simTotals({ months, option_a_upfront: aUpfront, option_a_monthly: aMonthly, option_b_upfront: bUpfront, option_b_monthly: bMonthly });
    return { months, aUpfront, aMonthly, bUpfront, bMonthly, ...t };
  });

  function openCreate() {
    editing = null;
    title = '';
    monthsText = '12';
    labelA = '';
    upfrontA = '';
    monthlyA = '';
    labelB = '';
    upfrontB = '';
    monthlyB = '';
    errors = {};
    formError = '';
    sheetOpen = true;
  }

  function openEdit(it: SimulationItem) {
    editing = it;
    title = it.title;
    monthsText = String(it.months);
    labelA = it.option_a_label;
    upfrontA = it.option_a_upfront ? moneyField(it.option_a_upfront, cur) : '';
    monthlyA = it.option_a_monthly ? moneyField(it.option_a_monthly, cur) : '';
    labelB = it.option_b_label;
    upfrontB = it.option_b_upfront ? moneyField(it.option_b_upfront, cur) : '';
    monthlyB = it.option_b_monthly ? moneyField(it.option_b_monthly, cur) : '';
    errors = {};
    formError = '';
    sheetOpen = true;
  }

  function validate(): SimulationInput | null {
    const errs: typeof errors = {};
    const titleClean = title.trim();
    if (!titleClean) errs.title = t('Judul wajib diisi.', 'Title is required.');
    else if (titleClean.length > 120) errs.title = t('Judul maksimal 120 karakter.', 'Title is at most 120 characters.');
    const months = parseMonths(monthsText);
    if (months === null) errs.months = t('Masukkan durasi antara 1 dan 600 bulan.', 'Duration is 1–600 months.');
    const la = labelA.trim();
    const lb = labelB.trim();
    if (!la) errs.labelA = t('Nama opsi A wajib diisi.', 'Option A name is required.');
    else if (la.length > 80) errs.labelA = t('Maksimal 80 karakter.', 'At most 80 characters.');
    if (!lb) errs.labelB = t('Nama opsi B wajib diisi.', 'Option B name is required.');
    else if (lb.length > 80) errs.labelB = t('Maksimal 80 karakter.', 'At most 80 characters.');
    const readAmount = (text: string, field: string): number => {
      if (!text.trim()) return 0;
      const v = parseMoneyField(text, cur);
      if (v === null || !Number.isInteger(v) || v < 0) {
        if (field === 'a') errs.amountA = t('Nominal tidak valid.', 'Invalid amount.');
        else errs.amountB = t('Nominal tidak valid.', 'Invalid amount.');
        return 0;
      }
      return v;
    };
    const aU = readAmount(upfrontA, 'a');
    const aM = readAmount(monthlyA, 'a');
    const bU = readAmount(upfrontB, 'b');
    const bM = readAmount(monthlyB, 'b');
    errors = errs;
    if (Object.keys(errs).length || months === null) return null;
    return {
      title: titleClean,
      months,
      option_a_label: la,
      option_a_upfront: aU,
      option_a_monthly: aM,
      option_b_label: lb,
      option_b_upfront: bU,
      option_b_monthly: bM
    };
  }

  async function save() {
    if (saving) return;
    const input = validate();
    if (!input) return;
    saving = true;
    formError = '';
    try {
      if (editing) {
        const updated = await updateSimulation(editing.id, input);
        items = items.map((i) => (i.id === editing!.id ? { ...i, ...updated } : i));
        toast(t('Simulasi diperbarui.', 'Simulation updated.'), { tone: 'success' });
      } else {
        const created = await createSimulation(input);
        items = [created, ...items];
        toast(t('Simulasi disimpan.', 'Simulation saved.'), { tone: 'success' });
      }
      sheetOpen = false;
    } catch (e) {
      formError = errorText(e, t('Simulasi tidak dapat disimpan.', 'Simulation could not be saved.'));
    } finally {
      saving = false;
    }
  }

  // ----------------------------------------------------------- delete

  let confirmOpen = $state(false);
  let deleting = $state<SimulationItem | null>(null);

  function askDelete(it: SimulationItem) {
    deleting = it;
    confirmOpen = true;
  }

  async function doDelete() {
    const target = deleting;
    if (!target) return;
    try {
      await deleteSimulation(target.id);
      items = items.filter((i) => i.id !== target.id);
      toast(t('Simulasi dihapus.', 'Simulation deleted.'), { tone: 'success' });
    } catch (e) {
      toast(errorText(e, t('Simulasi tidak dapat dihapus.', 'Simulation could not be deleted.')), { tone: 'error' });
    }
  }
</script>

<svelte:head><title>{pageTitle(t('Simulasi', 'Simulation'))}</title></svelte:head>

<div class="bd-page v3-page">
  <div class="v3-spread">
    <p class="v3-hint">{t('Bandingkan total pengeluaran dari dua pilihan selama beberapa bulan ke depan sebelum memutuskan.', 'Compare two options before deciding: calculate total spending over the coming months.')}</p>
    <Button variant="primary" icon="plus" onclick={openCreate}>{t('Buat simulasi', 'Create simulation')}</Button>
  </div>

  <ModeState loading={loading} error={loadError} onretry={load} label={t('Memuat simulasi…', 'Loading simulations…')} />

  {#if !loading && !loadError}
    {#if items.length === 0}
      <EmptyState
        icon="sliders"
        title={t('Belum ada simulasi', 'No simulations yet')}
        body={t('Masukkan dua pilihan untuk melihat mana yang lebih hemat. Contoh perbandingan: beli tunai dengan beli kredit, atau sewa dengan beli.', 'Examples: cash vs credit, or rent vs buy. Enter two options and see which costs less.')}
        actionLabel={t('Buat simulasi pertama', 'Create first simulation')}
        onaction={openCreate}
      />
    {:else}
      {#each items as it (it.id)}
        {@const totals = totalsOf(it)}
        <article class="v3-card">
          <div class="v3-sechead">
            <div style="min-width:0">
              <h2 class="v3-sectitle">{it.title}</h2>
              <span class="v3-note">{t('Dibandingkan selama', 'Compared over')} {it.months} {t('bulan', 'months')}</span>
            </div>
            <div class="v3-row" style="flex-wrap:nowrap">
              <Badge tone="neutral">{it.months} {t('bulan', 'months')}</Badge>
              <Button variant="ghost" size="sm" icon="edit" class="v3-icon-btn" aria-label={t('Ubah simulasi ' + it.title, 'Edit simulation ' + it.title)} onclick={() => openEdit(it)} />
              <Button variant="ghost" size="sm" icon="trash" class="v3-icon-btn" aria-label={t('Hapus simulasi ' + it.title, 'Delete simulation ' + it.title)} onclick={() => askDelete(it)} />
            </div>
          </div>

          <div class="v3-grid--2">
            <div class="v3-opt" class:v3-opt--win={totals.cheaper === 'a'}>
              <div class="v3-opt__head">
                <span class="v3-opt__label">{it.option_a_label}</span>
                {#if totals.cheaper === 'a'}<Badge tone="success"><Icon name="check" size="sm" /> {t('Lebih hemat', 'Cheaper')}</Badge>{/if}
              </div>
              <span class="v3-opt__total">{money(totals.aTotal, cur)}</span>
              <span class="v3-note">{t('Total', 'Total')} {it.months} {t('bulan', 'months')}</span>
              <div class="v3-kv"><span>{t('Bayar di awal', 'Upfront payment')}</span><span>{money(it.option_a_upfront, cur)}</span></div>
              <div class="v3-kv"><span>{t('Per bulan', 'Per month')}</span><span>{money(it.option_a_monthly, cur)}</span></div>
            </div>
            <div class="v3-opt" class:v3-opt--win={totals.cheaper === 'b'}>
              <div class="v3-opt__head">
                <span class="v3-opt__label">{it.option_b_label}</span>
                {#if totals.cheaper === 'b'}<Badge tone="success"><Icon name="check" size="sm" /> {t('Lebih hemat', 'Cheaper')}</Badge>{/if}
              </div>
              <span class="v3-opt__total">{money(totals.bTotal, cur)}</span>
              <span class="v3-note">{t('Total', 'Total')} {it.months} {t('bulan', 'months')}</span>
              <div class="v3-kv"><span>{t('Bayar di awal', 'Upfront payment')}</span><span>{money(it.option_b_upfront, cur)}</span></div>
              <div class="v3-kv"><span>{t('Per bulan', 'Per month')}</span><span>{money(it.option_b_monthly, cur)}</span></div>
            </div>
          </div>

          {#if totals.cheaper === 'tie'}
            <p class="v3-saving"><Icon name="check" size="sm" /> {t('Total biaya kedua opsi sama.', 'Both options cost the same.')}</p>
          {:else}
            <p class="v3-saving">
              <Icon name="piggy-bank" size="sm" />
              {t('Selisih', 'Difference')} {money(totals.saving, cur)} — {totals.cheaper === 'a' ? it.option_a_label : it.option_b_label} {t('lebih hemat', 'is cheaper')}.
            </p>
          {/if}
        </article>
      {/each}
    {/if}
  {/if}
</div>

<Sheet bind:open={sheetOpen} title={editing ? t('Ubah simulasi', 'Edit simulation') : t('Simulasi baru', 'New simulation')} onclose={() => { formError = ''; errors = {}; }}>
  <form class="v3-sheet-form" onsubmit={(e) => { e.preventDefault(); void save(); }}>
    {#if formError}
      <div class="bd-alert bd-alert--error" role="alert">
        <Icon name="error" class="bd-alert__icon" />
        <div class="bd-alert__body"><span>{formError}</span></div>
      </div>
    {/if}
    <Input label={t('Judul simulasi', 'Simulation title')} bind:value={title} maxlength={120} required error={errors.title} placeholder={t('Contoh: Beli motor tunai atau kredit', 'Example: Cash vs credit for a motorcycle')} autofocus />
    <Input label={t('Durasi (bulan)', 'Duration (months)')} type="text" inputmode="numeric" maxlength={3} bind:value={monthsText} required error={errors.months} placeholder="12" />

    <div class="v3-sheet-sec">
      <div class="v3-sheet-sec__title">
        <span>{t('Opsi A', 'Option A')}</span>
        {#if preview.cheaper === 'a' && preview.months > 0}<Badge tone="success">{t('Lebih hemat', 'Cheaper')}</Badge>{/if}
      </div>
      <Input label={t('Nama opsi A', 'Option A name')} bind:value={labelA} maxlength={80} required error={errors.labelA} placeholder={t('Contoh: Beli tunai', 'Example: Buy in cash')} />
      <div class="v3-fields--row">
        <MoneyInput label={t('Bayar di awal', 'Upfront payment')} bind:value={upfrontA} currency={cur} error={errors.amountA} placeholder="0" />
        <MoneyInput label={t('Cicilan per bulan', 'Monthly installment')} bind:value={monthlyA} currency={cur} error={errors.amountA} placeholder="0" />
      </div>
    </div>

    <div class="v3-sheet-sec">
      <div class="v3-sheet-sec__title">
        <span>{t('Opsi B', 'Option B')}</span>
        {#if preview.cheaper === 'b' && preview.months > 0}<Badge tone="success">{t('Lebih hemat', 'Cheaper')}</Badge>{/if}
      </div>
      <Input label={t('Nama opsi B', 'Option B name')} bind:value={labelB} maxlength={80} required error={errors.labelB} placeholder={t('Contoh: Kredit 12 bulan', 'Example: 12-month credit')} />
      <div class="v3-fields--row">
        <MoneyInput label={t('Bayar di awal', 'Upfront payment')} bind:value={upfrontB} currency={cur} error={errors.amountB} placeholder="0" />
        <MoneyInput label={t('Cicilan per bulan', 'Monthly installment')} bind:value={monthlyB} currency={cur} error={errors.amountB} placeholder="0" />
      </div>
    </div>

    {#if preview.months > 0}
      <div class="v3-card v3-card--soft" style="gap:var(--space-2)">
        <div class="v3-kv"><span>{t('Total', 'Total')} {preview.months} {t('bulan', 'months')} · {t('Opsi A', 'Option A')}</span><span>{money(preview.aTotal, cur)}</span></div>
        <div class="v3-kv"><span>{t('Total', 'Total')} {preview.months} {t('bulan', 'months')} · {t('Opsi B', 'Option B')}</span><span>{money(preview.bTotal, cur)}</span></div>
        {#if preview.cheaper === 'tie'}
          <span class="v3-note">{t('Total biaya kedua opsi sama.', 'Both options cost the same.')}</span>
        {:else}
          <span class="v3-note">{t('Selisih', 'Difference')} {money(preview.saving, cur)} — {preview.cheaper === 'a' ? t('Opsi A', 'Option A') : t('Opsi B', 'Option B')} {t('lebih hemat', 'is cheaper')}.</span>
        {/if}
      </div>
    {/if}  </form>


    {#snippet footer()}
      <Button variant="ghost" onclick={() => (sheetOpen = false)} disabled={saving}>{t('Batal', 'Cancel')}</Button>
      <span class="bd-spacer" style="flex:1"></span>
      <Button variant="primary" loading={saving} disabled={saving} onclick={save}>{editing ? t('Simpan perubahan', 'Save changes') : t('Simpan simulasi', 'Save simulation')}</Button>
    {/snippet}
</Sheet>

<ConfirmDialog
  bind:open={confirmOpen}
  title={t('Hapus simulasi?', 'Delete simulation?')}
  message={deleting ? t('Simulasi "' + deleting.title + '" akan dihapus.', 'The simulation "' + deleting.title + '" will be deleted.') : ''}
  confirmLabel={t('Hapus simulasi', 'Delete')}
  danger
  onconfirm={doDelete}
  oncancel={() => (deleting = null)}
/>
