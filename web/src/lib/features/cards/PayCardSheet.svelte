<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Select from '$lib/ui/Select.svelte';
  import AmountField from '$lib/features/budgets/AmountField.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { cardBill, cardGroupBill, lastAccountId } from '$lib/stores/selectors';
  import { payCard, suggestedSource } from '$lib/actions/card';
  import { payCardGroup, suggestedGroupSource, groupLabel } from './group';
  import { formatMoney } from '$lib/i18n/format';
  import { haptic } from '$lib/motion/haptics';
  import { t } from '$lib/i18n/lang.svelte';

  // groupIds set = pay the shared-limit group (one transfer per card that owes money).
  let { accountId, groupIds = undefined, open = $bindable(false) }: { accountId: string; groupIds?: string[]; open?: boolean } = $props();

  const card = $derived(ledger.get('accounts', accountId));
  const grouped = $derived(!!groupIds && groupIds.length > 1);
  const bill = $derived(grouped ? null : cardBill(accountId));
  const gbill = $derived(grouped ? cardGroupBill(accountId) : null);
  const cur = $derived(card?.currency ?? 'IDR');
  const outstanding = $derived(grouped ? (gbill?.outstanding ?? 0) : (bill?.outstanding ?? 0));
  const minPay = $derived.by(() => {
    if (!grouped) return Math.min(bill?.minPayment ?? 0, outstanding);
    let total = 0;
    for (const id of groupIds ?? []) {
      const b = cardBill(id);
      total += Math.min(b?.minPayment ?? 0, b?.outstanding ?? 0);
    }
    return Math.min(total, outstanding);
  });
  const title = $derived(
    grouped
      ? t('Bayar tagihan ' + (groupLabel(card?.limit_group) || 'gabungan'), 'Pay ' + (groupLabel(card?.limit_group) || 'combined') + ' bill')
      : t('Bayar tagihan ' + (card?.name ?? ''), 'Pay ' + (card?.name ?? '') + ' bill')
  );
  let mode = $state<'full' | 'min' | 'other'>('full');
  let custom = $state(0);
  let from = $state('');
  let busy = $state(false);
  let wasOpen = false;

  const sources = $derived(ledger.accounts.filter((a) => !a.archived && ['cash', 'bank', 'ewallet'].includes(a.kind) && a.currency === cur));
  const amount = $derived(mode === 'full' ? outstanding : mode === 'min' ? minPay : custom);
  const error = $derived(amount <= 0 ? t('Nominal harus lebih dari 0.', 'Amount must be greater than 0.') : '');

  $effect(() => {
    if (open && !wasOpen) {
      mode = outstanding > 0 ? 'full' : 'other';
      custom = 0;
      const s = grouped ? suggestedGroupSource(groupIds ?? [], lastAccountId()) : suggestedSource(accountId, lastAccountId());
      from = s && sources.some((a) => a.id === s) ? s : (sources[0]?.id ?? '');
    }
    wasOpen = open;
  });

  async function pay() {
    if (error || !from) {
      haptic('error');
      return;
    }
    busy = true;
    try {
      if (grouped) await payCardGroup({ accountId, fromAccountId: from, amount });
      else await payCard({ cardId: accountId, fromAccountId: from, amount });
      open = false;
    } finally {
      busy = false;
    }
  }
</script>

<Sheet bind:open {title}>
  <div class="pc">
    <div class="pc__chips" role="group" aria-label={t('Jumlah pembayaran', 'Payment amount')}>
      <button type="button" class="bd-chip" aria-pressed={mode === 'full'} disabled={outstanding <= 0} onclick={() => (mode = 'full')}>{t('Seluruh sisa tagihan', 'Full bill')}</button>
      <button type="button" class="bd-chip" aria-pressed={mode === 'min'} disabled={outstanding <= 0 || minPay <= 0} onclick={() => (mode = 'min')}>{t('Pembayaran minimum', 'Minimum')}</button>
      <button type="button" class="bd-chip" aria-pressed={mode === 'other'} onclick={() => (mode = 'other')}>{t('Nominal lain', 'Other')}</button>
    </div>
    {#if mode === 'other'}
      <AmountField bind:value={custom} label={t('Nominal', 'Amount')} currency={cur} autofocus help={custom > outstanding && outstanding > 0 ? t('Kelebihan pembayaran menjadi saldo kredit pada kartu.', 'More than the bill; the rest becomes a card credit balance.') : undefined} />
    {:else}
      <p class="pc__amt bd-display bd-num">{formatMoney(amount, cur)}</p>
      <p class="bd-caption">{mode === 'full' ? t('Sisa tagihan', 'Current outstanding bill') : t('Pembayaran minimum', 'Minimum payment')}</p>
    {/if}
    {#if grouped}
      <p class="bd-muted" style="margin:0;font-size:var(--text-sm-size)">
        {t('Pembayaran masuk ke kartu yang masih punya sisa tagihan. Bendahara mencatatnya per kartu.', 'Paid to the cards that still have an outstanding bill. One payment, recorded per card.')}
      </p>
    {/if}
    {#if sources.length}
      <Select bind:value={from} label={t('Dompet sumber pembayaran', 'From account')} options={sources.map((a) => ({ value: a.id, label: a.name }))} />
    {:else}
      <p class="bd-muted">{t('Belum ada dompet tunai, rekening bank, atau dompet digital dalam ' + cur + '.', 'No cash or bank account in ' + cur + ' yet.')}</p>
    {/if}
  </div>
  {#snippet footer()}
    <Button variant="primary" size="lg" block loading={busy} disabled={!!error || !from} onclick={pay}>{t('Bayar', 'Pay')} {formatMoney(amount, cur)}</Button>
  {/snippet}
</Sheet>

<style>
  .pc {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .pc__chips {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .pc__amt {
    margin: 0;
    font-size: var(--text-h2-size);
    line-height: var(--text-h2-line);
  }
</style>
