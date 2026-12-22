<script lang="ts">
  import { base } from '$app/paths';
  import Ring from '$lib/charts/Ring.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { budgetSummary } from '$lib/stores/selectors';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { lastDayOfMonth } from '$domain/date.js';
  import { formatCompact } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  const month = $derived(ui.month);
  const sum = $derived(budgetSummary(month));
  const budgeted = $derived(sum.items.filter((i) => i.available != null));
  const top = $derived([...budgeted].sort((a, b) => b.pct - a.pct).slice(0, 3));
  const tot = $derived(sum.totals);
  const pct = $derived(tot.available > 0 ? tot.spent / tot.available : tot.spent > 0 ? 2 : 0);
  const st = (p: number) => (p > 1 ? 'over' : p >= 0.8 ? 'warn' : 'ok');
  const daysLeft = $derived(
    month === session.currentMonth ? lastDayOfMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7))) - Number(session.today.slice(8, 10)) + 1 : 0
  );
  const label = $derived(
    tot.remaining < 0
      ? t('Melebihi batas sebesar Rp ', 'Over Rp ') + formatCompact(-tot.remaining).replace('Rp ', '')
      : t('Sisa ', 'Left ') + formatCompact(tot.remaining) + (daysLeft > 0 ? ' · ' + formatCompact(Math.floor(tot.remaining / daysLeft)) + t('/hari', '/day') : '')
  );
  const name = (id: string) => ledger.category(id)?.name ?? t('Kategori', 'Category');
</script>

{#if budgeted.length}
  <a class="bd-card bd-card--pad br" href="{base}/anggaran" aria-label={t('Buka halaman Anggaran', 'Budgets, open budgets page')}>
    <div class="br__head">
      <h2 class="bd-section-title">{t('Anggaran', 'Budgets')}</h2>
      <Icon name="chevron-right" size="sm" class="bd-item__chev" />
    </div>
    <div class="br__body">
      <Ring value={pct} size={104} stroke={11} status={st(pct)} ariaLabel={t('', 'Budget used: ') + Math.round(pct * 100) + t(' persen dari anggaran terpakai', '%')}>
        <span class="bd-display bd-num" style="font-size:var(--text-h5-size)">{Math.round(pct * 100)}%</span>
        <span class="bd-caption">{t('terpakai', 'used')}</span>
      </Ring>
      <div class="br__small">
        {#each top as it (it.category_id)}
          <div class="br__s">
            <Ring value={it.pct} size={52} stroke={6} status={it.status === 'none' ? 'accent' : it.status} ariaLabel={t('Anggaran untuk ', '') + name(it.category_id) + t(': ', ' ') + Math.round(it.pct * 100) + t(' persen terpakai', '%')}>
              <span class="bd-num" style="font-size:11px;font-weight:600">{Math.round(it.pct * 100)}</span>
            </Ring>
            <span class="br__n">{name(it.category_id)}</span>
          </div>
        {/each}
      </div>
    </div>
    <p class="br__label bd-num">{label}</p>
  </a>
{/if}

<style>
  .br {
    display: block;
    color: inherit;
    text-decoration: none;
  }
  .br__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: var(--space-3);
  }
  .br__body {
    display: flex;
    align-items: center;
    gap: var(--space-4);
  }
  .br__small {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--space-2);
  }
  .br__s {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .br__n {
    max-width: 100%;
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .br__label {
    margin: var(--space-3) 0 0;
    font-size: var(--text-sm-size);
    color: var(--color-text-muted);
  }
</style>
