<script lang="ts">
  import { base } from '$app/paths';
  import CountUp from '$lib/ui/CountUp.svelte';
  import Meter from '$lib/ui/Meter.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import BudgetDialog from './BudgetDialog.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { budgetCycleFor, budgetSummaryCycle, showRemainingEnabled, warnBeforeOverEnabled, type BudgetChildStatus, type BudgetItem } from '$lib/stores/selectors';
  import { hswipe } from '$lib/motion/gestures';
  import { flyIn, stagger } from '$lib/motion/transitions';
  import { isReduced } from '$lib/motion/reduced.svelte';
  import { formatMoney, formatCompact, formatMonth, formatDate } from '$lib/i18n/format';
  import { startFeatureWatchers } from '$lib/features/dashboard/watchers.svelte';
  import { onMount } from 'svelte';
  import { t } from '$lib/i18n/lang.svelte';

  onMount(() => {
    startFeatureWatchers();
  });

  const month = $derived(ui.month);
  const cycle = $derived(budgetCycleFor(month));
  const period = $derived(cycle.period);
  const monthKey = $derived(cycle.monthKey);
  const sum = $derived(budgetSummaryCycle(monthKey));
  const rows = $derived(sum.items.filter((i) => i.available != null));
  // Categories without any cap at all (own or subcategory): "Belum ada batas". A parent whose
  // only caps sit on its subcategories now rolls up into `available`, so it moves to the main list.
  const loose = $derived(sum.items.filter((i) => i.available == null && i.spent > 0).sort((a, b) => b.spent - a.spent));
  const totals = $derived(sum.totals);
  const pct = $derived(totals.available > 0 ? totals.spent / totals.available : totals.spent > 0 ? 2 : 0);
  const statusOf = (s: string) => (s === 'warn' ? 'warn' : s === 'over' ? 'over' : 'ok');
  const showRemaining = $derived(showRemainingEnabled());
  const warnOn = $derived(warnBeforeOverEnabled());
  const periodIsActive = $derived(session.today >= period.start && session.today <= period.end);
  const perDay = $derived.by(() => {
    if (!periodIsActive) return session.today > period.end ? t('Periode sudah selesai', 'Period is over') : t('Periode belum dimulai', 'Period has not started');
    if (totals.remaining < 0) return t('Pengeluaran periode ini sudah melebihi anggaran', 'This period’s budget is already exceeded');
    const daysLeft = Math.max(1, period.daysAfterToday + 1);
    return formatCompact(Math.floor(totals.remaining / daysLeft)) + t(' per hari sampai ', ' per day until ') + formatDate(period.end, { short: true });
  });
  const heroLabel = $derived(showRemaining ? (totals.remaining < 0 ? t('Melebihi anggaran', 'Over budget') : t('Sisa anggaran', 'Budget left')) : t('Terpakai', 'Used'));
  const heroValue = $derived(showRemaining ? Math.abs(totals.remaining) : totals.spent);
  function remainText(v: number): string {
    return v < 0 ? t('Melebihi batas sebesar ', 'Over ') + formatCompact(Math.abs(v)) : t('Sisa ', 'Left ') + formatCompact(v);
  }
  const name = (id: string) => ledger.category(id)?.name ?? t('Kategori', 'Category');
  // Subcategory caps ride along on their parent row (feedback 10, 2026-12-12).
  const childrenOf = (it: BudgetItem): BudgetChildStatus[] => it.children ?? [];

  let dlgOpen = $state(false);
  let dlgCat = $state<string | null>(null);
  function edit(id: string | null) {
    dlgCat = id;
    dlgOpen = true;
  }
  let dx = $state(0);
</script>

{#snippet childRows(list: BudgetChildStatus[])}
  {#each list as ch (ch.category_id)}
    <div class="bl__child" data-testid="budget-child">
      <span class="bl__child-top">
        <span class="bl__child-name">{name(ch.category_id)}</span>
        <span class="bd-num bl__child-pct">{Math.round(ch.pct === Infinity ? 999 : ch.pct * 100)}%</span>
      </span>
      <Meter value={ch.spent} max={Math.max(1, ch.effective)} status={warnOn ? statusOf(ch.status) : 'accent'} label={t('Pengeluaran untuk ' + name(ch.category_id), 'Spent ' + name(ch.category_id))} />
      <span class="bl__bottom">
        <span class="bd-item__sub bd-num">
          {#if showRemaining}{remainText(ch.remaining)} · {t('terpakai', 'spent')} {formatCompact(ch.spent)} {t('dari', 'of')} {formatCompact(ch.effective)}{:else}{formatCompact(ch.spent)} {t('dari', 'of')} {formatCompact(ch.effective)} · {remainText(ch.remaining)}{/if}
        </span>
        {#if warnOn && ch.status === 'warn'}<Badge tone="warning">{t('Hampir habis', 'Almost used up')}</Badge>{:else if warnOn && ch.status === 'over'}<Badge tone="error">{t('Lewat batas', 'Over cap')}</Badge>{/if}
      </span>
    </div>
  {/each}
{/snippet}

{#if rows.length === 0 && loose.length === 0 && ledger.budgets.length === 0}
  <EmptyState icon="target" title={t('Belum ada batas belanja', 'No spending caps yet')} body={t('Atur batas belanja per kategori. Bendahara memberi tahu saat belanja mendekati batas.', 'Set a cap per category and Bendahara will warn you as you approach it.')} actionLabel={t('Atur batas pertama', 'Set the first cap')} onaction={() => edit(null)} />
{:else}
  <div class="bd-page">
    <section
      class="bl__hero" aria-label={t('Ringkasan anggaran', 'Budget summary')}
      use:hswipe={{ onSwipe: (d) => ui.setMonth(d === 'left' ? ui.nextMonth : ui.prevMonth), onDrag: (x) => (dx = x), onEnd: () => (dx = 0) }}
      style="transform:translateX({isReduced() ? 0 : dx}px);transition:{dx === 0 ? 'transform 200ms var(--bd-ease-out)' : 'none'}"
    >
      <span class="bd-caption">{heroLabel} · {formatMonth(month)}</span>
      <CountUp class="bd-hero-num" value={heroValue} format={(n) => formatMoney(n, 'IDR')} />
      <Meter value={totals.spent} max={Math.max(1, totals.available)} status={warnOn ? (pct > 1 ? 'over' : pct >= 0.8 ? 'warn' : 'ok') : 'accent'} label={t('Anggaran terpakai', 'Budget used')} />
      <span class="bd-caption bd-num">{formatDate(period.start, { short: true })} – {formatDate(period.end, { short: true })}</span>
      <span class="bd-muted bd-num" style="font-size:var(--text-sm-size)">{perDay}</span>
      <span class="bd-caption bd-num">
        {#if showRemaining}
          {t('Terpakai', 'Spent')} {formatMoney(totals.spent, 'IDR')} {t('dari', 'of')} {formatMoney(totals.available, 'IDR')}
        {:else}
          {remainText(totals.remaining)} {t('dari batas', 'of limit')} {formatMoney(totals.available, 'IDR')}
        {/if}
      </span>
    </section>

    <div class="bd-card" data-testid="budget-list">
      {#each rows as it, n (it.category_id)}
        <div class="bl__group">
          <button type="button" class="bd-item bl__row" onclick={() => edit(it.category_id)} in:flyIn={{ y: 8, delay: stagger(n) }}>
            <Disc icon={ledger.category(it.category_id)?.icon} colour={ledger.category(it.category_id)?.colour} />
            <span class="bd-item__body" style="gap:6px">
              <span class="bl__top">
                <span class="bd-item__title">{name(it.category_id)}</span>
                <span class="bd-num bl__pct">{Math.round(it.pct === Infinity ? 999 : it.pct * 100)}%</span>
              </span>
              <Meter value={it.spent} max={Math.max(1, it.available ?? 0)} status={warnOn ? statusOf(it.status) : 'accent'} label={t('Pengeluaran untuk ' + name(it.category_id), 'Spent ' + name(it.category_id))} />
              <span class="bl__bottom">
                <span class="bd-item__sub bd-num">
                  {#if showRemaining}{remainText(it.remaining ?? 0)} · {t('terpakai', 'spent')} {formatCompact(it.spent)} {t('dari', 'of')} {formatCompact(it.available ?? 0)}{:else}{formatCompact(it.spent)} {t('dari', 'of')} {formatCompact(it.available ?? 0)} · {remainText(it.remaining ?? 0)}{/if}
                </span>
                {#if warnOn && it.status === 'warn'}<Badge tone="warning">{t('Hampir habis', 'Almost used up')}</Badge>{:else if warnOn && it.status === 'over'}<Badge tone="error">{t('Lewat batas', 'Over cap')}</Badge>{/if}
              </span>
              {#if it.carry !== 0}<span class="bd-caption bd-num">{t('termasuk sisa bulan lalu', 'including last month\'s remainder')} {formatMoney(it.carry, 'IDR')}</span>{/if}
              {#if it.children_effective > 0}<span class="bd-caption bd-num">{t('termasuk batas subkategori', 'including subcategories')} {formatMoney(it.children_effective, 'IDR')}</span>{/if}
            </span>
          </button>
          {@render childRows(childrenOf(it))}
        </div>
      {/each}
    </div>

    {#if loose.length}
      <section aria-label={t('Tanpa batas', 'No cap')}>
        <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Belum ada batas', 'No cap yet')}</h2>
        <div class="bd-card">
          {#each loose as it (it.category_id)}
            <div class="bd-item">
              <Disc icon={ledger.category(it.category_id)?.icon} colour={ledger.category(it.category_id)?.colour} />
              <span class="bd-item__body">
                <span class="bd-item__title">{name(it.category_id)}</span>
                <span class="bd-item__sub bd-num">{t('Terpakai', 'Spent')} {formatMoney(it.spent, 'IDR')}</span>
              </span>
              <Button size="sm" variant="ghost" onclick={() => edit(it.category_id)}>{t('Atur batas', 'Set cap')}</Button>
            </div>
            {@render childRows(childrenOf(it))}
          {/each}
        </div>
      </section>
    {/if}
    <Button icon="plus" onclick={() => edit(null)}>{t('Tambah batas', 'Add cap')}</Button>
    <a class="bl__more" href="{base}/riwayat?tab=statistik">{t('Lihat statistik pengeluaran', 'View spending statistics')}</a>
  </div>
{/if}

<BudgetDialog categoryId={dlgCat} {month} bind:open={dlgOpen} />

<style>
  .bl__hero {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .bl__group + .bl__group {
    border-top: var(--border-width) solid var(--color-border);
  }
  /* Keep the loose-list separators when a child row sits between two parents. */
  .bl__child + .bd-item {
    border-top: var(--border-width) solid var(--color-border);
  }
  .bl__row {
    padding-top: var(--space-3);
    padding-bottom: var(--space-3);
    align-items: flex-start;
  }
  .bl__top,
  .bl__bottom {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .bl__pct {
    font-weight: 600;
    font-size: var(--text-sm-size);
  }
  /* Nested subcategory cap rows (feedback 10): indented under their parent, same meter read-out. */
  .bl__child {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: var(--space-2) var(--space-4) var(--space-2) calc(var(--space-4) + 40px);
    background: var(--color-surface-sunken);
    border-top: var(--border-width) solid var(--color-border);
  }
  .bl__child-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }
  .bl__child-name {
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .bl__child-pct {
    font-weight: 600;
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
  }
  .bl__more {
    color: var(--color-accent-text);
    font-size: var(--text-sm-size);
    min-height: var(--bd-touch);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
</style>
