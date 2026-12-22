<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Input from '$lib/ui/Input.svelte';
  import AmountField from '$lib/features/budgets/AmountField.svelte';
  import { splitPayment } from '$domain/loan.js';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { loanSchedule, lastAccountId } from '$lib/stores/selectors';
  import { payInstalment } from '$lib/actions/loan';
  import { formatMoney, formatDate } from '$lib/i18n/format';
  import { haptic } from '$lib/motion/haptics';
  import { t } from '$lib/i18n/lang.svelte';

  /** k = null: extra payment outside the schedule ("Bayar di luar jadwal"). */
  let { loanId, k, open = $bindable(false) }: { loanId: string; k: number | null; open?: boolean } = $props();

  const loan = $derived(ledger.get('loans', loanId));
  const row = $derived(k == null ? undefined : loanSchedule(loanId).find((r) => r.k === k));
  const payable = $derived(loan?.direction !== 'receivable');
  let amount = $state(0);
  let from = $state('');
  let date = $state('');
  let busy = $state(false);
  let wasOpen = false;

  const accounts = $derived(ledger.accounts.filter((a) => !a.archived && ['cash', 'bank', 'ewallet'].includes(a.kind) && a.currency === 'IDR'));
  const split = $derived(loan && k != null && amount > 0 ? splitPayment(loan, k, amount) : null);
  const error = $derived(amount <= 0 ? t('Nominal harus lebih dari 0.', 'Amount must be greater than 0.') : '');

  $effect(() => {
    if (open && !wasOpen) {
      amount = row?.instalment ?? 0;
      date = session.today;
      const pref = loan?.pay_account_id ?? lastAccountId();
      from = pref && accounts.some((a) => a.id === pref) ? pref : (accounts[0]?.id ?? '');
    }
    wasOpen = open;
  });

  async function go() {
    if (!loan || error || !from) {
      haptic('error');
      return;
    }
    busy = true;
    try {
      await payInstalment({ loan, k, amount, fromAccountId: from, date });
      open = false;
    } finally {
      busy = false;
    }
  }
  const title = $derived(k == null ? t('Catat pembayaran di luar jadwal', 'Pay outside the schedule') : (payable ? t('Bayar cicilan ke-', 'Pay instalment #') : t('Terima cicilan ke-', 'Receive instalment #')) + k);
</script>

<Sheet bind:open {title}>
  <div class="pi">
    {#if row}<p class="bd-muted">{t('Jatuh tempo', 'Due')} {formatDate(row.dueDate)} · {t('cicilan', 'instalment')} {formatMoney(row.instalment, 'IDR')}</p>{/if}
    <AmountField bind:value={amount} label={t('Nominal', 'Amount')} {error} autofocus={k == null} />
    {#if split}
      <p class="bd-caption bd-num">{t('Pokok', 'Principal')} {formatMoney(split.principal, 'IDR')} · {t('Bunga', 'Interest')} {formatMoney(split.interest, 'IDR')}</p>
    {/if}
    {#if accounts.length}
      <Select bind:value={from} label={payable ? t('Dompet sumber pembayaran', 'From account') : t('Dompet penerima cicilan', 'Into account')} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
    {:else}
      <p class="bd-muted">{t('Belum ada dompet tunai, rekening bank, atau dompet digital dalam rupiah.', 'No cash or bank account in rupiah yet.')}</p>
    {/if}
    <Input type="date" bind:value={date} label={t('Tanggal', 'Date')} max={session.today} />
  </div>
  {#snippet footer()}
    <Button variant="primary" size="lg" block loading={busy} disabled={!!error || !from} onclick={go}>{payable ? t('Bayar', 'Pay') : t('Catat', 'Record')} {formatMoney(amount, 'IDR')}</Button>
  {/snippet}
</Sheet>

<style>
  .pi {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
</style>
