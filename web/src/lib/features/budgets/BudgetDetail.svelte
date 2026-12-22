<script lang="ts">
  import { base } from '$app/paths';
  import Bars from '$lib/charts/Bars.svelte';
  import CountUp from '$lib/ui/CountUp.svelte';
  import Meter from '$lib/ui/Meter.svelte';
  import Button from '$lib/ui/Button.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import TxRow from '$lib/features/transactions/TxRow.svelte';
  import BudgetDialog from './BudgetDialog.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { budgetCycleFor, budgetSummaryCycle, showRemainingEnabled, warnBeforeOverEnabled } from '$lib/stores/selectors';
  import { monthsEndingAt } from '$lib/features/stats/series';
  import { monthShort, formatCompact, formatMoney, formatDate, formatMonth } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  let { categoryId }: { categoryId: string } = $props();
  const month = $derived(ui.month);
  const cycle = $derived(budgetCycleFor(month));
  const period = $derived(cycle.period);
  const monthKey = $derived(cycle.monthKey);
  const cat = $derived(ledger.category(categoryId));
  const months = $derived(monthsEndingAt(monthKey, 6));
  const items = $derived(months.map((m) => budgetSummaryCycle(m).items.find((i) => i.category_id === categoryId)));
  const cur = $derived(items[items.length - 1]);
  const data = $derived(months.map((m, i) => ({ label: monthShort(Number(m.slice(5, 7))), title: formatMonth(m), a: items[i]?.available ?? 0, b: items[i]?.spent ?? 0 })));
  const ids = $derived(new Set([categoryId, ...ledger.categories.filter((c) => c.parent_id === categoryId).map((c) => c.id)]));
  const txs = $derived(ledger.transactions.filter((tx) => tx.kind === 'expense' && !!tx.category_id && ids.has(tx.category_id) && tx.date >= period.start && tx.date <= period.end));
  const showRemaining = $derived(showRemainingEnabled());
  const warnOn = $derived(warnBeforeOverEnabled());
  const heroLabel = $derived(showRemaining && cur?.available != null ? ((cur.remaining ?? 0) < 0 ? t('Melebihi anggaran', 'Over budget') : t('Sisa anggaran', 'Budget remaining')) : t('Terpakai', 'Spent'));
  const heroValue = $derived(showRemaining && cur?.available != null ? Math.abs(cur.remaining ?? 0) : (cur?.spent ?? 0));
  let dlg = $state(false);
  const aria = $derived(t('Pengeluaran dan batas kategori ', 'Spent and cap ') + (cat?.name ?? '') + t(' selama 6 bulan: ', ' over 6 months: ') + data.map((d) => d.title + t(': ', ' spent ') + formatCompact(d.b) + t(' terpakai dari ', ' of ') + formatCompact(d.a)).join('; ') + '.');
</script>

{#if !cat}
  <EmptyState icon="target" title={t('Kategori tidak ditemukan', 'Category not found')} body={t('Kategori ini mungkin sudah dihapus.', 'This category may have been deleted.')} actionLabel={t('Kembali ke anggaran', 'Back to budgets')} href="{base}/anggaran" />
{:else}
  <div class="bd-page">
    <section class="bd__hero">
      <span class="bd-caption">{cat.name} · {formatMonth(month)} · {heroLabel}</span>
      <CountUp class="bd-hero-num" value={heroValue} format={(n) => formatMoney(n, 'IDR')} />
      <span class="bd-caption bd-num">{formatDate(period.start, { short: true })} – {formatDate(period.end, { short: true })}</span>
      {#if cur?.available != null}
        <Meter value={cur.spent} max={Math.max(1, cur.available)} status={warnOn ? (cur.status === 'over' ? 'over' : cur.status === 'warn' ? 'warn' : 'ok') : 'accent'} label={t('Terpakai', 'Spent')} />
        <span class="bd-muted bd-num" style="font-size:var(--text-sm-size)">
          {t('Batas', 'Cap')} {formatMoney(cur.available, 'IDR')} · {showRemaining ? t('Terpakai ', 'Spent ') + formatMoney(cur.spent, 'IDR') : t('Sisa ', 'Left ') + formatMoney(cur.remaining ?? 0, 'IDR')}
        </span>
        {#if cur.children_effective > 0}
          <span class="bd-caption bd-num">
            {#if cur.own_effective != null}
              {t('Batas kategori', 'Category cap')} {formatMoney(cur.own_effective, 'IDR')} + {t('subkategori', 'subcategories')} {formatMoney(cur.children_effective, 'IDR')} = {formatMoney(cur.effective ?? 0, 'IDR')}
            {:else}
              {t('Batas dari subkategori', 'Cap from subcategories')} {formatMoney(cur.children_effective, 'IDR')}
            {/if}
          </span>
        {/if}
      {:else}
        <span class="bd-muted">{t('Belum ada batas untuk bulan ini.', 'No cap for this month yet.')}</span>
      {/if}
      <div><Button size="sm" onclick={() => (dlg = true)}>{cur?.available != null ? t('Ubah batas', 'Edit cap') : t('Atur batas', 'Set cap')}</Button></div>
    </section>

    <section class="bd-card bd-card--pad" aria-label={t('Enam bulan terakhir', 'Last six months')}>
      <h2 class="bd-section-title" style="margin-bottom:var(--space-3)">{t('6 bulan terakhir', 'Last 6 months')}</h2>
      <Bars {data} colours={['var(--color-border-strong)', 'var(--color-accent)']} names={[t('Batas', 'Cap'), t('Terpakai', 'Spent')]} highlight={5} format={formatCompact} ariaLabel={aria} />
    </section>

    <section aria-label={t('Transaksi', 'Transactions')}>
      <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Transaksi', 'Transactions')} {formatMonth(month)}</h2>
      {#if txs.length}
        <div class="bd-card">{#each txs as tx (tx.id)}<TxRow tx={tx} />{/each}</div>
      {:else}
        <p class="bd-muted">{t('Belum ada pengeluaran untuk kategori ini selama periode tersebut.', 'No spending in this category this period yet.')}</p>
      {/if}
    </section>
  </div>
  <BudgetDialog {categoryId} {month} bind:open={dlg} />
{/if}

<style>
  .bd__hero {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
</style>
