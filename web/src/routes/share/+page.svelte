<script lang="ts">
  import { page } from '$app/state';
  import { base } from '$app/paths';
  import { pageTitle } from '$lib/i18n/strings';
  import { formatMoney } from '$lib/i18n/format';
  import { addTx } from '$lib/actions/tx';
  import { toast } from '$lib/stores/ui.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { lastAccountId } from '$lib/stores/selectors';
  import { accountFitsKind } from '$lib/features/add/preview';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Textarea from '$lib/ui/Textarea.svelte';
  import Select from '$lib/ui/Select.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import {
    parseShareText, parseMoneyField, moneyField, baseCur, errorText, kindLabel
  } from '$lib/features/v3-wealth/shared';
  import { t } from '$lib/i18n/lang.svelte';

  const cur = $derived(baseCur());
  const sharedText = $derived(page.url.searchParams.get('text') ?? '');
  const sharedTitle = $derived(page.url.searchParams.get('title') ?? '');
  const sharedUrl = $derived(page.url.searchParams.get('url') ?? '');
  const hasSharedParams = $derived(!!(sharedText || sharedTitle || sharedUrl));

  let lastKey = '';
  let sourceText = $state('');
  let rawInput = $state('');
  let amountText = $state('');
  let description = $state('');
  let parsed = $state(false);
  let parseMessage = $state('');
  let kind = $state<'expense' | 'income'>('expense');
  let accountId = $state('');
  let categoryId = $state('');
  let date = $state(session.today);
  let saving = $state(false);
  let saved = $state(false);
  let formError = $state('');
  let fieldErrors = $state<Record<string, string>>({});
  let lastSaved = $state<{ amount: number; kind: 'expense' | 'income'; note: string; accountName: string; categoryName: string; date: string } | null>(null);

  const showForm = $derived(parsed || hasSharedParams);

  function applyParse(src: string, title = '', url = '') {
    const res = parseShareText(src);
    amountText = res.amount != null ? moneyField(res.amount, cur) : '';
    let desc = res.description;
    if (!desc && title && title.trim() !== src.trim()) desc = title.trim();
    if (!desc && url) desc = url.trim();
    description = desc.slice(0, 500);
    parsed = true;
    saved = false;
    fieldErrors = {};
    formError = '';
    parseMessage = res.amount != null
      ? t('Nominal dari teks: ' + formatMoney(res.amount, cur) + '. Periksa nominal. Jika perlu, ubah nilainya.', 'Amount recognized: ' + formatMoney(res.amount, cur) + '. Check and adjust if needed.')
      : t('Nominal tidak ditemukan. Isi kolom Nominal secara manual.', 'No amount found. Fill it in manually below.');
  }

  $effect(() => {
    const key = sharedText + '\u0001' + sharedTitle + '\u0001' + sharedUrl;
    if (key === lastKey) return;
    lastKey = key;
    saved = false;
    lastSaved = null;
    const src = (sharedText || sharedTitle || '').trim();
    sourceText = src || sharedUrl;
    if (!src && !sharedUrl) {
      parsed = false;
      amountText = '';
      description = '';
      parseMessage = '';
      rawInput = '';
      return;
    }
    if (src) applyParse(src, sharedTitle, sharedUrl);
    else {
      amountText = '';
      description = (sharedTitle || sharedUrl).slice(0, 500);
      parsed = true;
      parseMessage = t('Teks tidak berisi nominal. Isi kolom Nominal secara manual.', 'The text has no amount. Fill it in manually below.');
    }
  });

  function parseFromInput() {
    const text = rawInput.trim();
    if (!text) {
      parseMessage = t('Isi kolom Teks transaksi.', 'Write the transaction text first.');
      return;
    }
    sourceText = text;
    applyParse(text);
  }

  const usableAccounts = $derived(
    ledger.accounts.filter((a) => !a.deleted_at && !a.archived && accountFitsKind(kind, a.kind))
  );
  const accountOptions = $derived(
    usableAccounts.map((a) => ({ value: a.id, label: a.name + ' · ' + kindLabel(a.kind) }))
  );

  $effect(() => {
    const usable = ledger.accounts.filter((a) => !a.deleted_at && !a.archived && accountFitsKind(kind, a.kind));
    if (!accountId || !usable.some((a) => a.id === accountId)) {
      const last = lastAccountId(session.memberId);
      const pick = usable.find((a) => a.id === last)?.id ?? usable[0]?.id ?? '';
      if (pick !== accountId) accountId = pick;
    }
  });

  const categoryOptions = $derived.by(() => {
    const list = ledger.categories.filter((c) => !c.deleted_at && !c.archived && c.kind === kind);
    const tops = list.filter((c) => !c.parent_id).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'id'));
    const out: { value: string; label: string }[] = [];
    for (const top of tops) {
      out.push({ value: top.id, label: top.name });
      const kids = list.filter((c) => c.parent_id === top.id).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'id'));
      for (const k of kids) out.push({ value: k.id, label: top.name + ' · ' + k.name });
    }
    for (const c of list) {
      if (!out.some((o) => o.value === c.id)) out.push({ value: c.id, label: c.name });
    }
    return out;
  });

  function setKind(k: 'expense' | 'income') {
    if (kind === k) return;
    kind = k;
    const c = categoryId ? ledger.category(categoryId) : undefined;
    if (c && c.kind !== k) categoryId = '';
    fieldErrors = {};
  }

  async function save() {
    if (saving) return;
    const errs: Record<string, string> = {};
    const amount = parseMoneyField(amountText, cur);
    if (amount === null || amount <= 0) errs.amount = t('Masukkan nominal lebih dari 0.', 'Amount is required and must be greater than 0.');
    if (!accountId) errs.account = t('Pilih dompet.', 'Choose a wallet.');
    if (!categoryId) errs.category = t('Pilih kategori.', 'Choose a category.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errs.date = t('Tanggal wajib diisi.', 'Date is required.');
    if (description.length > 500) errs.description = t('Catatan maksimal 500 karakter.', 'Note is at most 500 characters.');
    fieldErrors = errs;
    if (Object.keys(errs).length) return;
    saving = true;
    formError = '';
    try {
      await addTx({
        kind,
        date,
        account_id: accountId,
        category_id: categoryId,
        amount: amount as number,
        note: description.trim()
      });
      lastSaved = {
        amount: amount as number,
        kind,
        note: description.trim(),
        accountName: ledger.account(accountId)?.name ?? t('Dompet', 'Wallet'),
        categoryName: ledger.category(categoryId)?.name ?? t('Kategori', 'Category'),
        date
      };
      saved = true;
      toast(t('Transaksi disimpan · ' + formatMoney(amount as number, cur), 'Transaction saved · ' + formatMoney(amount as number, cur)), { tone: 'success' });
    } catch (e) {
      formError = errorText(e, t('Transaksi gagal disimpan.', 'Transaction could not be saved.'));
    } finally {
      saving = false;
    }
  }

  function resetForNext() {
    saved = false;
    lastSaved = null;
    amountText = '';
    description = '';
    categoryId = '';
    kind = 'expense';
    date = session.today;
    rawInput = '';
    sourceText = '';
    parseMessage = '';
    formError = '';
    fieldErrors = {};
    parsed = hasSharedParams;
  }
</script>

<svelte:head><title>{pageTitle(t('Catat transaksi dari teks yang dibagikan', 'Record from Share'))}</title></svelte:head>

<div class="bd-page vw-page">
  <div class="vw-share">
    {#if !showForm}
      <section class="v3-card v3-card--pad vw-stack" aria-label={t('Baca isi teks transaksi', 'Parse transaction text')}>
        <div class="v3-stack" style="gap:var(--space-1)">
          <h1 class="v3-sectitle">{t('Catat dari teks yang dibagikan', 'Record from shared text')}</h1>
          <p class="v3-hint">{t('Tempel teks seperti "Makan siang 25rb" atau "Rp 25.000 kopi". Aplikasi mengambil nominal dan catatan dari teks secara otomatis.', 'Paste text like "Lunch 25k" or "Rp 25.000 coffee". The amount and note are parsed automatically.')}</p>
        </div>
        <Textarea label={t('Teks transaksi', 'Transaction text')} bind:value={rawInput} rows={3} placeholder={t('Contoh: Makan siang 25rb', 'Example: Lunch 25k')} />
        {#if parseMessage}<p class="v3-note" role="status">{parseMessage}</p>{/if}
        <div class="v3-actions">
          <Button variant="primary" icon="sparkles" onclick={parseFromInput}>{t('Baca teks transaksi', 'Parse')}</Button>
        </div>
      </section>
    {:else if !saved}
      {#if sourceText}
        <section class="v3-card v3-card--pad vw-share-origin" aria-label={t('Teks yang dibagikan', 'Shared text')}>
          <span class="v3-note">{t('Teks yang dibagikan', 'Shared text')}</span>
          <p class="v3-hint" style="color:var(--color-text)">“{sourceText}”</p>
          {#if parseMessage}<span class="v3-note" role="status">{parseMessage}</span>{/if}
        </section>
      {/if}

      <section class="v3-card v3-card--pad vw-stack" aria-label={t('Formulir transaksi', 'Transaction form')}>
        <div class="v3-stack" style="gap:2px">
          <h1 class="v3-sectitle">{t('Catat transaksi', 'Record transaction')}</h1>
          <p class="v3-hint">{t('Periksa nominal, jenis, dompet, dan kategori sebelum menyimpan.', 'Check the amount, type, wallet, and category before saving.')}</p>
        </div>
        {#if formError}
          <Alert tone="error">{formError}</Alert>
        {/if}
        <form class="v3-sheet-form" onsubmit={(e) => { e.preventDefault(); void save(); }}>
          <MoneyInput label={t('Nominal', 'Amount')} bind:value={amountText} currency={cur} required error={fieldErrors.amount} placeholder="0" />
          <Input label={t('Catatan', 'Note')} bind:value={description} maxlength={500} error={fieldErrors.description} placeholder={t('Misalnya: makan siang', 'E.g. lunch')} />
          <div class="bd-field">
            <span class="bd-label" id="vw-share-kind">{t('Jenis transaksi', 'Transaction type')}</span>
            <div class="vw-seg" role="group" aria-labelledby="vw-share-kind">
              <button type="button" class="vw-seg__btn" aria-pressed={kind === 'expense'} onclick={() => setKind('expense')}>
                <Icon name="trending-down" size="sm" /> {t('Pengeluaran', 'Expense')}
              </button>
              <button type="button" class="vw-seg__btn" aria-pressed={kind === 'income'} onclick={() => setKind('income')}>
                <Icon name="trending-up" size="sm" /> {t('Pemasukan', 'Income')}
              </button>
            </div>
          </div>
          <div class="v3-fields v3-fields--row">
            <Select label={t('Dompet', 'Wallet')} bind:value={accountId} options={accountOptions} required error={fieldErrors.account} placeholder={t('Pilih dompet', 'Choose a wallet')} />
            <Select label={t('Kategori', 'Category')} bind:value={categoryId} options={categoryOptions} required error={fieldErrors.category} placeholder={t('Pilih kategori', 'Choose a category')} />
          </div>
          <Input label={t('Tanggal', 'Date')} type="date" bind:value={date} required error={fieldErrors.date} />
          <div class="v3-actions">
            <Button type="submit" variant="primary" icon="check" loading={saving} disabled={saving}>{t('Simpan transaksi', 'Save transaction')}</Button>
            <Button variant="ghost" href={base + '/'}>{t('Batal', 'Cancel')}</Button>
          </div>
        </form>
      </section>
    {:else if lastSaved}
      <section class="v3-card v3-card--pad vw-share-success" role="status" aria-label={t('Transaksi tersimpan', 'Transaction saved')}>
        <span class="vw-successicon"><Icon name="check" size="lg" /></span>
        <div class="v3-stack" style="gap:var(--space-1)">
          <h1 class="v3-sectitle">{t('Transaksi tercatat', 'Transaction recorded')}</h1>
          <p class="v3-hint">
            {lastSaved.kind === 'income' ? t('Pemasukan', 'Income') : t('Pengeluaran', 'Expense')} <strong>{formatMoney(lastSaved.amount, cur)}</strong> · {lastSaved.categoryName} · {lastSaved.accountName} · {lastSaved.date}
          </p>
          {#if lastSaved.note}<p class="v3-note">“{lastSaved.note}”</p>{/if}
        </div>
        <div class="vw-linkrow">
          <Button variant="primary" href={base + '/'}>{t('Kembali ke Beranda', 'Back to Home')}</Button>
          <Button variant="secondary" href={base + '/riwayat'}>{t('Lihat riwayat', 'View history')}</Button>
          <Button variant="ghost" icon="plus" onclick={resetForNext}>{t('Catat lagi', 'Record again')}</Button>
        </div>
      </section>
    {/if}
  </div>
</div>
