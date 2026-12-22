<script lang="ts">
  import HBars from '$lib/charts/HBars.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { cycleTransactions } from '$lib/stores/selectors';
  import { formatCompact } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  let { month }: { month: string } = $props();
  const rows = $derived.by(() => {
    const m = new Map<string, number>();
    for (const tx of cycleTransactions(month)) if (tx.kind === 'expense') m.set(tx.account_id, (m.get(tx.account_id) ?? 0) + tx.base_amount);
    return [...m.entries()]
      .map(([id, value]) => ({ label: ledger.account(id)?.name ?? t('Dompet', 'Account'), value, colour: 'var(--bd-' + (ledger.account(id)?.colour ?? 'cat-0') + ')' }))
      .sort((a, b) => b.value - a.value);
  });
</script>

{#if rows.length}
  <section class="bd-card bd-card--pad" aria-label={t('Pengeluaran per dompet', 'By account')}>
    <h2 class="bd-section-title" style="margin-bottom:var(--space-3)">{t('Pengeluaran per dompet', 'By account')}</h2>
    <HBars {rows} format={formatCompact} ariaLabel={t('Pengeluaran per dompet: ', 'Spending by account: ') + rows.map((r) => r.label + ' ' + formatCompact(r.value)).join(', ') + '.'} />
  </section>
{/if}
