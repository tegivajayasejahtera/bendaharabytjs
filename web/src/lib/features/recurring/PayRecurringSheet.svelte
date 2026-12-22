<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Input from '$lib/ui/Input.svelte';
  import AmountField from '$lib/features/budgets/AmountField.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { payOccurrence } from '$lib/actions/recurring';
  import { formatMoney, formatDate } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  /** Edit amount / date / account before saving the occurrence as a transaction. */
  let { ruleId, date, open = $bindable(false) }: { ruleId: string; date: string; open?: boolean } = $props();
  const rule = $derived(ledger.get('recurring', ruleId));
  const acc = $derived(ledger.get('accounts', rule?.account_id));
  let amount = $state(0);
  let paidOn = $state('');
  let account = $state('');
  let busy = $state(false);
  let wasOpen = false;
  const accounts = $derived(ledger.accounts.filter((a) => !a.archived && ['cash', 'bank', 'ewallet', 'credit_card'].includes(a.kind)));

  $effect(() => {
    if (open && !wasOpen && rule) {
      amount = rule.amount;
      paidOn = session.today;
      account = rule.account_id;
    }
    wasOpen = open;
  });

  async function go() {
    if (!rule || amount <= 0) return;
    busy = true;
    try {
      await payOccurrence(rule, date, { amount, date: paidOn, account_id: account });
      open = false;
    } finally {
      busy = false;
    }
  }
  const verb = $derived(rule?.kind === 'income' ? t('Catat', 'Record') : t('Bayar', 'Pay'));
</script>

<Sheet bind:open title="{verb} {rule?.name ?? ''}">
  <div class="pr">
    <p class="bd-muted">{t('Jatuh tempo', 'Due')} {formatDate(date)}</p>
    <AmountField bind:value={amount} label={t('Nominal', 'Amount')} currency={acc?.currency ?? 'IDR'} error={amount <= 0 ? t('Nominal harus lebih dari 0.', 'Amount must be greater than 0.') : ''} />
    <Select bind:value={account} label={rule?.kind === 'income' ? t('Dompet penerima', 'Into account') : t('Dompet sumber', 'From account')} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
    <Input type="date" bind:value={paidOn} label={t('Tanggal', 'Date')} />
  </div>
  {#snippet footer()}
    <Button variant="primary" size="lg" block loading={busy} disabled={amount <= 0} onclick={go}>{verb} {formatMoney(amount, acc?.currency ?? 'IDR')}</Button>
  {/snippet}
</Sheet>

<style>
  .pr {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
</style>
