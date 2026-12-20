<script lang="ts">
  import { base } from '$app/paths';
  import TxRow from '$lib/features/transactions/TxRow.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { t } from '$lib/i18n/lang.svelte';

  const rows = $derived(ledger.transactions.filter((t) => !t.parent_id || t.kind === 'transfer').slice(0, 5));
</script>

{#if rows.length}
  <section aria-label={t('Terakhir dicatat', 'Recently recorded')}>
    <div class="rl__head">
      <h2 class="bd-section-title">{t('Terakhir dicatat', 'Recently recorded')}</h2>
      <a class="rl__all" href="{base}/riwayat">{t('Lihat semua', 'View all')}</a>
    </div>
    <div class="bd-card">
      {#each rows as tx (tx.id)}
        <TxRow tx={tx} />
      {/each}
    </div>
  </section>
{/if}

<style>
  .rl__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: var(--space-2);
  }
  .rl__all {
    font-size: var(--text-sm-size);
    color: var(--color-accent-text);
    min-height: var(--bd-touch);
    display: inline-flex;
    align-items: center;
  }
</style>
