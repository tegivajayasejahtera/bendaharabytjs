<script lang="ts">
  import Input from '$lib/ui/Input.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Button from '$lib/ui/Button.svelte';
  import AccountAvatar from '$lib/ui/AccountAvatar.svelte';
  import RowCard from '../RowCard.svelte';
  import { defaultAccountRows, type SeedAccountRow } from '../shared';
  import { repo } from '$lib/db/repo';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { uuidv7 } from '$domain/uuid.js';
  import { CURRENCIES, POPULAR } from '$domain/currency.js';
  import { parseMinorText } from '$lib/features/accounts/moneytext';
  import { formatMoney } from '$lib/i18n/format';
  import { ACCOUNT_KIND_LABEL } from '$lib/i18n/strings';
  import { formatCurrencyOption } from '$lib/i18n/currency';
  import type { AccountKind } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  const KIND_EN: Record<string, string> = { cash: 'Cash', bank: 'Bank', ewallet: 'E-wallet', credit_card: 'Credit card', loan_payable: 'Payable', loan_receivable: 'Receivable' };
  const kindLabel = (k: string) => t(ACCOUNT_KIND_LABEL[k as AccountKind] ?? k, KIND_EN[k] ?? k);

  // Each member enters their own accounts: owner_member_id is always the signed-in member (2026-12-12).
  let { data = $bindable() }: { data?: { rows: SeedAccountRow[] } } = $props();
  const blank = (name = '', kind: AccountKind = 'bank'): SeedAccountRow => ({ key: uuidv7(), name, kind, currency: 'IDR', balance: '' });
  const existing = $derived(ledger.accounts.filter((a) => ['cash', 'bank', 'ewallet'].includes(a.kind) && !a.archived));
  let prefill = data === undefined;
  if (!data) data = { rows: [] };
  $effect.pre(() => {
    if (!prefill) return;
    prefill = false;
    // New household: one cash + one bank account for the signed-in member. Existing accounts (edit /
    // second-member review mode) leave the list empty so the household rows above are the only ones.
    data!.rows = defaultAccountRows(ledger.member(session.memberId), uuidv7, ledger.accounts.length > 0);
  });
  let error = $state('');
  let rowErr = $state<Record<string, string>>({});

  const kindOptions = (['cash', 'bank', 'ewallet'] as AccountKind[]).map((k) => ({ value: k, label: kindLabel(k) }));
  const currencyOptions = [...POPULAR, ...CURRENCIES.map((c: { code: string }) => c.code).filter((c: string) => !POPULAR.includes(c))].map((c: string) => ({ value: c, label: formatCurrencyOption(c) }));

  export function validate(): string | null {
    rowErr = {};
    error = '';
    const all = [...existing.map((a) => a.name), ...data!.rows.map((r) => r.name)];
    if (existing.length + data!.rows.length < 1) return (error = t('Tambahkan minimal satu dompet.', 'Add at least one account.'));
    for (const r of data!.rows) {
      const n = r.name.trim();
      if (!n) rowErr[r.key] = t('Isi nama dompet.', 'Account name is required.');
      else if (n.length > 60) rowErr[r.key] = t('Nama maksimal 60 karakter.', 'Name is at most 60 characters.');
      else if (all.filter((x) => x.trim().toLowerCase() === n.toLowerCase()).length > 1) rowErr[r.key] = t('Tiap dompet harus punya nama berbeda.', 'Account names must be unique.');
      else {
        const b = r.balance.trim() ? parseMinorText(r.balance, r.currency) : 0;
        if (b === null || b < 0) rowErr[r.key] = t('Isi saldo awal dengan angka 0 atau lebih.', 'Opening balance must be a number of 0 or more.');
      }
    }
    return Object.keys(rowErr).length ? t('Periksa dompet yang ditandai.', 'Check the highlighted accounts.') : null;
  }
  export async function commit() {
    let sort = ledger.accounts.reduce((m, a) => Math.max(m, a.sort), 0);
    const ops = data!.rows.map((r) => ({
      entity: 'accounts' as const,
      id: uuidv7(),
      data: {
        name: r.name.trim(), kind: r.kind, currency: r.currency, opening_balance: r.balance.trim() ? parseMinorText(r.balance, r.currency) : 0, opening_date: session.today,
        owner_member_id: session.memberId, icon: 'wallet', colour: r.kind === 'cash' ? 'cat-2' : r.kind === 'bank' ? 'cat-3' : 'cat-5', include_in_total: 1, sort: (sort += 10)
      }
    }));
    const cur = ledger.setting<string[]>('currencies');
    const added = [...new Set(data!.rows.map((r) => r.currency))].filter((c) => c !== 'IDR' && !cur.includes(c));
    const all = [...ops] as Parameters<typeof repo.batch>[0];
    if (added.length) all.push({ entity: 'settings', id: 'L:currencies', data: { id: 'L:currencies', member_id: null, key: 'currencies', value: [...cur, ...added] } });
    await repo.batch(all);
    data!.rows = [];
  }
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <p class="bd-muted">{t('Tambahkan dompet tunai, rekening bank, dan dompet digital. Isi saldo tiap dompet per hari ini.', 'Record wallets, bank accounts, and e-wallets with their balance today.')}</p>
  {#if existing.length}
    <div class="bd-card" data-testid="existing-accounts">
      {#each existing as a (a.id)}
        <div class="bd-item" style="cursor:default"><AccountAvatar id={a.id} /><span class="bd-item__body"><span class="bd-item__title">{a.name}</span><span class="bd-item__sub">{kindLabel(a.kind)}</span></span><span class="bd-item__value bd-amount">{formatMoney(a.opening_balance, a.currency)}</span></div>
      {/each}
    </div>
  {/if}
  {#each data.rows as r, i (r.key)}
    <RowCard title={t('Dompet ' + (existing.length + i + 1), 'Account ' + (existing.length + i + 1))} onremove={() => (data!.rows = data!.rows.filter((x) => x.key !== r.key))}>
      <Input label={t('Nama', 'Name')} bind:value={r.name} error={rowErr[r.key]} maxlength={60} />
      <div class="bd-grid-2">
        <Select label={t('Jenis', 'Type')} bind:value={r.kind} options={kindOptions} />
        <Select label={t('Mata uang', 'Currency')} bind:value={r.currency} options={currencyOptions} />
      </div>
      <MoneyInput label={t('Saldo awal', 'Opening balance')} bind:value={r.balance} currency={r.currency} />
    </RowCard>
  {/each}
  {#if error}<div class="bd-error" role="alert" data-testid="step-error">{error}</div>{/if}
  <Button variant="secondary" icon="plus" onclick={() => data!.rows.push(blank())}>{t('Tambah dompet', 'Add account')}</Button>
</div>
