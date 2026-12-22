<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Input from '$lib/ui/Input.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Switch from '$lib/ui/Switch.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import ColourPicker from '$lib/ui/ColourPicker.svelte';
  import DraftBanner from '$lib/features/drafts/DraftBanner.svelte';
  import { clearDraft } from '$lib/features/drafts/drafts';
  import { draftKey, persistDraft, resumeDraft, type FormSnapshot } from '$lib/features/drafts/snapshot';
  import { PICKER_ICONS, ACCOUNT_KIND_ICON } from '$lib/ui/icons/registry';
  import { CURRENCIES, POPULAR, exponent } from '$domain/currency.js';
  import { repo } from '$lib/db/repo';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { ACCOUNT_KIND_LABEL } from '$lib/i18n/strings';
  import { formatCurrencyOption } from '$lib/i18n/currency';
  import { parseMinorText, minorToText } from './moneytext';
  import type { Account, AccountKind } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let { open = $bindable(false), accountId = null, onsaved }: { open?: boolean; accountId?: string | null; onsaved?: (id: string) => void } = $props();

  const existing = $derived(accountId ? ledger.account(accountId) : undefined);
  const isLoan = $derived(existing ? existing.kind === 'loan_payable' || existing.kind === 'loan_receivable' : false);
  const used = $derived(!!existing && ledger.transactions.some((t) => t.account_id === existing.id || t.to_account_id === existing.id));

  let name = $state('');
  let kind = $state<AccountKind>('bank');
  let currency = $state('IDR');
  let balanceText = $state('');
  let openingDate = $state('');
  let owner = $state('');
  let icon = $state('');
  let colour = $state('cat-3');
  let include = $state(true);
  let limitText = $state('');
  let stmtDay = $state('25');
  let dueDay = $state('10');
  let minPct = $state('10');
  let minFloor = $state('50000');
  let error = $state<Record<string, string>>({});
  let busy = $state(false);
  let confirmDelete = $state(false);
  let showIcons = $state(false);

  // Draft (feedback 11): the sheet reopens with whatever the member had typed when the app closed.
  const draftName = $derived(draftKey('akun', accountId));
  let baseline: FormSnapshot = {};
  let hydrated = $state(false);
  let restored = $state(false);
  let wasOpen = false;
  let loadToken = 0;

  function snapshot(): FormSnapshot {
    return { name, kind, currency, balanceText, openingDate, owner, icon, colour, include, limitText, stmtDay, dueDay, minPct, minFloor };
  }

  function reset() {
    const a = existing;
    error = {};
    showIcons = false;
    name = a?.name ?? '';
    kind = a?.kind ?? 'bank';
    currency = a?.currency ?? 'IDR';
    const bal = a ? (a.kind === 'credit_card' ? -a.opening_balance : a.opening_balance) : 0;
    balanceText = a ? minorToText(bal, a.currency) : '';
    openingDate = a?.opening_date ?? session.today;
    owner = a ? (a.owner_member_id ?? '') : session.memberId;
    icon = a?.icon ?? '';
    colour = a?.colour ?? 'cat-3';
    include = a ? !!a.include_in_total : true;
    limitText = a?.credit_limit ? minorToText(a.credit_limit, a.currency) : '';
    stmtDay = String(a?.statement_day ?? 25);
    dueDay = String(a?.due_day ?? 10);
    minPct = String(a?.min_payment_pct ?? 10);
    minFloor = String(a?.min_payment_floor ?? 50000);
    baseline = snapshot();
  }

  function applyDraft(d: FormSnapshot) {
    const s = { ...baseline, ...d };
    name = String(s.name ?? '');
    kind = (s.kind as AccountKind) ?? 'bank';
    currency = String(s.currency ?? 'IDR');
    balanceText = String(s.balanceText ?? '');
    openingDate = String(s.openingDate ?? '');
    owner = String(s.owner ?? '');
    icon = String(s.icon ?? '');
    colour = String(s.colour ?? 'cat-3');
    include = typeof s.include === 'boolean' ? s.include : true;
    limitText = String(s.limitText ?? '');
    stmtDay = String(s.stmtDay ?? '25');
    dueDay = String(s.dueDay ?? '10');
    minPct = String(s.minPct ?? '10');
    minFloor = String(s.minFloor ?? '50000');
  }

  function startNew() {
    reset();
    restored = false;
    hydrated = true;
    clearDraft(draftName);
  }

  $effect(() => {
    if (open) {
      if (wasOpen) return;
      wasOpen = true;
      hydrated = false;
      restored = false;
      reset();
      const token = ++loadToken;
      void resumeDraft<FormSnapshot>(draftName, baseline).then((d) => {
        if (token !== loadToken || !open) return;
        if (d) {
          applyDraft(d);
          restored = true;
        }
        hydrated = true;
      });
      return;
    }
    if (!wasOpen) return;
    wasOpen = false;
    hydrated = false;
    restored = false;
    clearDraft(draftName);
  });

  // Mirror every field into the draft while the sheet is open (debounced by the store).
  $effect(() => {
    if (!hydrated || !open) return;
    persistDraft(draftName, snapshot(), baseline);
  });

  function kindLabel(k: AccountKind): string {
    const en: Record<string, string> = { cash: 'Cash', bank: 'Bank', ewallet: 'E-wallet', credit_card: 'Credit card', loan_payable: 'Payable', loan_receivable: 'Receivable' };
    return t(ACCOUNT_KIND_LABEL[k], en[k] ?? ACCOUNT_KIND_LABEL[k]);
  }
  const kindOptions = $derived(
    isLoan
      ? [{ value: kind, label: kindLabel(kind) }]
      : (['cash', 'bank', 'ewallet', 'credit_card'] as AccountKind[]).map((k) => ({ value: k, label: kindLabel(k), disabled: used && existing!.kind !== k }))
  );
  const currencyOptions = $derived(
    [...POPULAR, ...CURRENCIES.map((c) => c.code).filter((c: string) => !POPULAR.includes(c))].map((c: string) => ({ value: c, label: formatCurrencyOption(c) }))
  );
  const ownerOptions = $derived(ledger.members.map((m) => ({ value: m.id, label: m.display_name })));
  const displayIcon = $derived(icon || ACCOUNT_KIND_ICON[kind]);

  function validate(): boolean {
    const e: Record<string, string> = {};
    if (!name.trim()) e.name = t('Isi nama dompet.', 'Account name is required.');
    else if (name.trim().length > 60) e.name = t('Nama maksimal 60 karakter.', 'Name can be at most 60 characters.');
    else if (ledger.accounts.some((a) => a.id !== existing?.id && a.name.trim().toLowerCase() === name.trim().toLowerCase() && !a.archived)) e.name = t('Nama dompet sudah dipakai.', 'Account name is already taken.');
    if (!isLoan) {
      const b = balanceText.trim() ? parseMinorText(balanceText, currency) : 0;
      if (b === null) e.balance = t('Saldo tidak valid.', 'Invalid balance.');
      else if (kind === 'credit_card' && b < 0) e.balance = t('Isi tagihan saat ini dengan angka positif.', 'Enter the current bill as a positive number.');
    }
    if (kind === 'credit_card') {
      const l = parseMinorText(limitText, currency);
      if (!l || l <= 0) e.limit = t('Limit harus lebih dari 0.', 'Limit must be greater than 0.');
      const sd = Number(stmtDay);
      const dd = Number(dueDay);
      if (!(sd >= 1 && sd <= 31)) e.stmt = t('Isi tanggal cetak tagihan dengan angka 1–31.', 'Statement date 1–31.');
      if (!(dd >= 1 && dd <= 31)) e.due = t('Isi tanggal jatuh tempo dengan angka 1–31.', 'Due date 1–31.');
    }
    error = e;
    return Object.keys(e).length === 0;
  }

  async function save() {
    if (!validate()) return;
    busy = true;
    try {
      const card = kind === 'credit_card';
      const bal = isLoan ? (existing?.opening_balance ?? 0) : (parseMinorText(balanceText, currency) ?? 0);
      const data: Record<string, unknown> = {
        name: name.trim(), kind, currency, opening_balance: card ? -Math.abs(bal) : bal, opening_date: openingDate || session.today,
        owner_member_id: owner || null, icon: icon || 'wallet', colour, include_in_total: include ? 1 : 0,
        credit_limit: card ? parseMinorText(limitText, currency) : null, statement_day: card ? Number(stmtDay) : null, due_day: card ? Number(dueDay) : null,
        min_payment_pct: card ? Number(minPct) || 10 : 10, min_payment_floor: card ? Number(minFloor.replace(/\D/g, '')) || 0 : 50000
      };
      if (isLoan) {
        delete data.opening_balance;
        delete data.kind;
        delete data.currency;
      }
      if (!existing) data.sort = ledger.accounts.reduce((m, a) => Math.max(m, a.sort), 0) + 10;
      const row = await repo.save('accounts', { ...(existing ? { id: existing.id } : {}), ...data });
      if (!existing && currency !== 'IDR') await addCurrency(currency);
      clearDraft(draftName);
      open = false;
      toast(t('Dompet tersimpan', 'Account saved'), { tone: 'success' });
      onsaved?.(row.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : t('Gagal menyimpan dompet.', 'Failed to save account.'), { tone: 'error' });
    } finally {
      busy = false;
    }
  }

  async function addCurrency(code: string) {
    const list = ledger.setting<string[]>('currencies');
    if (list.includes(code)) return;
    await repo.save('settings', { id: 'L:currencies', member_id: null, key: 'currencies', value: [...list, code] });
  }

  async function archive() {
    if (!existing) return;
    await repo.save('accounts', { id: existing.id, archived: existing.archived ? 0 : 1 });
    open = false;
    toast(existing.archived ? t('Dompet dipulihkan', 'Account restored') : t('Dompet diarsipkan', 'Account archived'));
  }
  async function del() {
    if (!existing) return;
    await repo.remove('accounts', existing.id);
    open = false;
    toast(t('Dompet dihapus', 'Account deleted'));
  }
</script>

<Sheet bind:open title={existing ? t('Ubah dompet', 'Edit account') : t('Tambah dompet', 'Add account')}>
  <div class="bd-page" style="gap:var(--space-4)" data-testid="account-form">
    {#if restored}<DraftBanner onrestart={startNew} />{/if}
    <Input label={t('Nama dompet', 'Account name')} bind:value={name} error={error.name} required placeholder={t('Contoh: BCA Pribadi', 'Example: BCA Personal')} maxlength={60} />
    <Select label={t('Jenis', 'Type')} bind:value={kind} options={kindOptions} disabled={isLoan} help={used ? t('Jenis dompet tidak bisa diubah setelah dipakai dalam transaksi.', 'Type cannot be changed after transactions use this account.') : undefined} />
    <Select label={t('Mata uang', 'Currency')} bind:value={currency} options={currencyOptions} disabled={used || isLoan} help={used ? t('Mata uang dompet tidak bisa diubah setelah dipakai dalam transaksi.', 'Currency is locked because it is already in use.') : undefined} />
    {#if !isLoan}
      <MoneyInput
        label={kind === 'credit_card' ? t('Tagihan saat ini', 'Current outstanding bill') : t('Saldo awal', 'Opening balance')} bind:value={balanceText} error={error.balance} currency={currency}
        help={kind === 'credit_card' ? t('Jumlah utang pada kartu ini.', 'Amount currently owed on this card.') : undefined}
      />
      <Input label={t('Tanggal saldo awal', 'Opening balance date')} type="date" bind:value={openingDate} />
    {/if}
    {#if kind === 'credit_card'}
      <MoneyInput label={t('Limit kartu', 'Card limit')} bind:value={limitText} error={error.limit} currency={currency} placeholder="20.000.000" required />
      <div class="bd-grid-2">
        <Input label={t('Tanggal cetak tagihan', 'Statement date')} bind:value={stmtDay} error={error.stmt} inputmode="numeric" />
        <Input label={t('Jatuh tempo', 'Due date')} bind:value={dueDay} error={error.due} inputmode="numeric" />
      </div>
      <div class="bd-grid-2">
        <Input label={t('Pembayaran minimum (%)', 'Minimum (%)')} bind:value={minPct} inputmode="decimal" />
        <MoneyInput label={t('Batas bawah pembayaran minimum', 'Minimum floor')} bind:value={minFloor} currency={currency} />
      </div>
    {/if}
    <Select label={t('Atas nama', 'Owned by')} bind:value={owner} options={ownerOptions} />
    <div class="bd-field">
      <span class="bd-label">{t('Ikon dan warna', 'Icon and colour')}</span>
      <div class="bd-row">
        <button type="button" class="bd-chip" onclick={() => (showIcons = !showIcons)} aria-expanded={showIcons}><Disc icon={displayIcon} {colour} size="sm" />{t('Ubah ikon', 'Change icon')}</button>
      </div>
      {#if showIcons}
        <div class="bd-chips" style="flex-wrap:wrap">
          {#each PICKER_ICONS as i (i)}
            <button type="button" class="bd-chip" aria-pressed={icon === i} aria-label={i} onclick={() => (icon = i)} style="padding:0 var(--space-2)"><Icon name={i} size="sm" /></button>
          {/each}
        </div>
      {/if}
      <ColourPicker bind:value={colour} />
    </div>
    <Switch bind:checked={include} label={t('Sertakan dalam total saldo', 'Include in total balance')} help={t('Saldo kas di Beranda mencakup dompet ini.', 'Counted in Cash balance on Home.')} />
    {#if existing && !isLoan}
      <div class="bd-row" style="gap:var(--space-2);flex-wrap:wrap">
        <Button variant="secondary" onclick={archive} icon="archive">{existing.archived ? t('Pulihkan', 'Restore') : t('Arsipkan', 'Archive')}</Button>
        {#if !used}<Button variant="ghost" icon="trash" class="danger-text" onclick={() => (confirmDelete = true)}>{t('Hapus', 'Delete')}</Button>{:else}<span class="bd-caption">{t('Dompet yang sudah punya transaksi hanya bisa diarsipkan.', 'Accounts with transactions can only be archived.')}</span>{/if}
      </div>
    {/if}
  </div>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (open = false)}>{t('Batal', 'Cancel')}</Button>
    <span class="bd-spacer"></span>
    <Button variant="primary" loading={busy} onclick={save} data-testid="account-save">{t('Simpan', 'Save')}</Button>
  {/snippet}
</Sheet>
<ConfirmDialog bind:open={confirmDelete} title={t('Hapus dompet?', 'Delete account?')} message={t('Dompet ini belum punya transaksi. Dompet akan dihapus.', 'This account has no transactions and will be deleted.')} confirmLabel={t('Hapus dompet', 'Delete')} danger onconfirm={del} />
