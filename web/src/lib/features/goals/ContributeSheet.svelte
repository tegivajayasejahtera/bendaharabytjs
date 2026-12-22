<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Select from '$lib/ui/Select.svelte';
  import AmountField from '$lib/features/budgets/AmountField.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { lastAccountId } from '$lib/stores/selectors';
  import { contribute } from '$lib/actions/goal';
  import { formatMoney } from '$lib/i18n/format';
  import { haptic } from '$lib/motion/haptics';
  import { t } from '$lib/i18n/lang.svelte';

  let { goalId, open = $bindable(false) }: { goalId: string; open?: boolean } = $props();
  const goal = $derived(ledger.get('goals', goalId));
  const goalAcc = $derived(ledger.get('accounts', goal?.account_id));
  let amount = $state(0);
  let from = $state('');
  let busy = $state(false);
  let submitted = $state(false);
  let wasOpen = false;
  const accounts = $derived(ledger.accounts.filter((a) => !a.archived && ['cash', 'bank', 'ewallet'].includes(a.kind) && a.currency === 'IDR' && a.id !== goal?.account_id));

  $effect(() => {
    if (open && !wasOpen) {
      submitted = false;
      amount = 0;
      const pref = lastAccountId();
      from = pref && accounts.some((a) => a.id === pref) ? pref : (accounts[0]?.id ?? '');
    }
    wasOpen = open;
  });
  const err = $derived(submitted && amount <= 0 ? t('Nominal harus lebih dari 0.', 'Amount must be greater than 0.') : '');

  async function go() {
    submitted = true;
    if (!goal || amount <= 0 || !from) {
      haptic('error');
      return;
    }
    busy = true;
    try {
      await contribute({ goal, amount, fromAccountId: from });
      open = false;
    } finally {
      busy = false;
    }
  }
</script>

<Sheet bind:open title={t('Tambah setoran', 'Add contribution')}>
  <div class="cs">
    <p class="bd-muted" style="margin:0">{t('Untuk target', 'For goal')} {goal?.name}</p>
    <AmountField bind:value={amount} label={t('Nominal', 'Amount')} error={err} autofocus />
    {#if accounts.length}
      <Select bind:value={from} label={goalAcc ? t('Dompet sumber setoran', 'From account') : t('Dompet', 'Account')} options={accounts.map((a) => ({ value: a.id, label: a.name }))}
        help={goalAcc ? undefined : t('Bendahara mencatat setoran sebagai pemasukan ke dompet ini.', 'The contribution is recorded as income to this account.')} />
    {:else}
      <p class="bd-muted">{t('Belum ada dompet tunai, rekening bank, atau dompet digital dalam rupiah.', 'No cash or bank account in rupiah yet.')}</p>
    {/if}
    {#if goalAcc}<p class="bd-caption" style="margin:0">{t('Masuk ke', 'Goes to')} {goalAcc.name}</p>{/if}
  </div>
  {#snippet footer()}
    <Button variant="primary" size="lg" block loading={busy} disabled={!from} onclick={go}>{t('Setor', 'Contribute')} {formatMoney(amount, 'IDR')}</Button>
  {/snippet}
</Sheet>

<style>
  .cs {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
</style>
