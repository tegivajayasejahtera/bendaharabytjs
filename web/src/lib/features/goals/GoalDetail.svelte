<script lang="ts">
  import { base } from '$app/paths';
  import { onMount } from 'svelte';
  import Ring from '$lib/charts/Ring.svelte';
  import Line from '$lib/charts/Line.svelte';
  import CountUp from '$lib/ui/CountUp.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import TxRow from '$lib/features/transactions/TxRow.svelte';
  import GoalForm from './GoalForm.svelte';
  import ContributeSheet from './ContributeSheet.svelte';
  import { buildProjection } from './projection';
  import { goalProgress as domainGoal } from '$domain/goal.js';
  import { lastDayOfMonth } from '$domain/date.js';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { goalProgress } from '$lib/stores/selectors';
  import { startFeatureWatchers } from '$lib/features/dashboard/watchers.svelte';
  import { archiveGoal } from '$lib/actions/goal';
  import { monthShort, formatMoney, formatCompact, formatMonth, formatDate } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  let { goalId }: { goalId: string } = $props();
  onMount(() => {
    startFeatureWatchers();
  });
  const goal = $derived(ledger.get('goals', goalId));
  const p = $derived(goalProgress(goalId));
  let editOpen = $state(false);
  let payOpen = $state(false);

  const proj = $derived.by(() => {
    if (!goal || !p) return null;
    const ctx = { accounts: ledger.accounts, txs: ledger.transactions, rates: ledger.rates };
    return buildProjection({
      today: session.today,
      startMonth: [goal.created_at.slice(0, 7), ledger.account(goal.account_id)?.opening_date.slice(0, 7), ...ledger.transactions.filter((tx) => tx.goal_id === goalId).map((tx) => tx.date.slice(0, 7))].filter((x): x is string => !!x).sort()[0],
      valueAt: (m) => (m === session.currentMonth ? p.current : (domainGoal(goal, ctx, m + '-' + String(lastDayOfMonth(Number(m.slice(0, 4)), Number(m.slice(5, 7)))).padStart(2, '0')).current as number)),
      rate: p.rate,
      target: goal.target_amount,
      targetDate: goal.target_date,
      projectedDate: p.projectedDate
    });
  });
  const contributions = $derived(ledger.transactions.filter((tx) => tx.goal_id === goalId));
  const aria = $derived(goal && p ? t('Kemajuan ' + goal.name + ': ', 'Progress for ' + goal.name + ': ') + formatMoney(p.current, 'IDR') + t(' dari ', ' of ') + formatMoney(goal.target_amount, 'IDR') + '.' : '');
</script>

{#if !goal || !p}
  <EmptyState icon="target" title={t('Target tidak ditemukan', 'Goal not found')} body={t('Target ini mungkin sudah dihapus.', 'This goal may have been deleted.')} actionLabel={t('Ke daftar target', 'Go to goal list')} href="{base}/tujuan" />
{:else}
  <div class="bd-page">
    <section class="gd__hero">
      <Ring value={p.pct} size={132} stroke={14} status={p.reached ? 'ok' : p.onTrack ? 'accent' : 'warn'} ariaLabel={aria}>
        <span class="bd-display bd-num" style="font-size:var(--text-h4-size)">{Math.round(p.pct * 100)}%</span>
        <span class="bd-caption">{p.reached ? t('tercapai', 'reached') : t('terkumpul', 'saved')}</span>
      </Ring>
      <div class="gd__side">
        <span class="bd-caption">{goal.name}</span>
        <CountUp class="bd-display gd__cur" value={p.current} format={(n) => formatMoney(n, 'IDR')} />
        <span class="bd-muted bd-num" style="font-size:var(--text-sm-size)">{t('dari', 'of')} {formatMoney(goal.target_amount, 'IDR')}</span>
        {#if goal.achieved_at}<Badge tone="success">{t('Tercapai', 'Reached')} {formatDate(goal.achieved_at.slice(0, 10), { short: true })}</Badge>{/if}
      </div>
    </section>

    <div class="gd__actions">
      <Button variant="primary" size="lg" block onclick={() => (payOpen = true)}>{t('Tambah setoran', 'Add contribution')}</Button>
    </div>

    <section aria-label={t('Rincian', 'Details')}>
      <dl class="gd__facts bd-card bd-card--pad">
        <div><dt>{t('Sisa', 'Remaining')}</dt><dd class="bd-num">{formatMoney(Math.max(0, goal.target_amount - p.current), 'IDR')}</dd></div>
        <div><dt>{t('Tanggal target', 'Target date')}</dt><dd>{goal.target_date ? formatDate(goal.target_date) : t('Tanpa batas waktu', 'No deadline')}</dd></div>
        <div><dt>{t('Perlu per bulan', 'Needed per month')}</dt><dd class="bd-num">{p.neededPerMonth != null ? formatMoney(p.neededPerMonth, 'IDR') : '-'}</dd></div>
        <div><dt>{t('Perkiraan bulan tercapai', 'Projected reach')}</dt><dd>{p.reached ? t('Sudah tercapai', 'Already reached') : p.projectedDate ? formatMonth(p.projectedDate.slice(0, 7)) : t('Belum ada perkiraan', 'No projection yet')}</dd></div>
        <div><dt>{t('Rata-rata tabungan bulanan', 'Saving rate')}</dt><dd class="bd-num">{p.rate && p.rate > 0 ? formatMoney(Math.round(p.rate), 'IDR') + t(' per bulan', '/mo') : '-'}</dd></div>
        <div><dt>{t('Dompet', 'Account')}</dt><dd>{ledger.account(goal.account_id)?.name ?? t('Tanpa dompet', 'No account')}</dd></div>
      </dl>
    </section>

    {#if proj}
      <section class="bd-card bd-card--pad" aria-label={t('Proyeksi', 'Projection')}>
        <h2 class="bd-section-title" style="margin-bottom:var(--space-3)">{t('Proyeksi', 'Projection')}</h2>
        <Line
          height={170} format={formatCompact} labelEvery={Math.ceil(proj.months.length / 6)}
          xLabels={proj.months.map((m) => monthShort(Number(m.slice(5, 7))))} xTitles={proj.months.map((m) => formatMonth(m))}
          ref={{ value: goal.target_amount, colour: 'var(--color-success)', label: t('Target', 'Target') }}
          ariaLabel={t('Perkiraan untuk ' + goal.name + ': terkumpul ', 'Projection for ' + goal.name + ': now ') + formatCompact(p.current) + t(' dari target ', ' of target ') + formatCompact(goal.target_amount)}
          series={[
            { id: 'proj', name: t('Proyeksi', 'Projection'), values: proj.projection, colour: 'var(--color-border-strong)', dashed: true, width: 2 },
            { id: 'act', name: t('Terkumpul', 'Saved'), values: proj.actual, colour: 'var(--color-accent)', area: true }
          ]}
        />
      </section>
    {/if}

    <section aria-label={t('Setoran', 'Contributions')}>
      <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Setoran', 'Contributions')}</h2>
      {#if contributions.length}
        <div class="bd-card">{#each contributions as tx (tx.id)}<TxRow tx={tx} swipe={false} />{/each}</div>
      {:else}
        <p class="bd-muted" style="margin:0">{t('Belum ada setoran. Ketuk Tambah setoran untuk mulai.', 'No contributions yet. Tap Add contribution to start.')}</p>
      {/if}
    </section>

    <div class="gd__more">
      <Button size="sm" variant="ghost" icon="edit" onclick={() => (editOpen = true)}>{t('Ubah', 'Edit')}</Button>
      <Button size="sm" variant="ghost" onclick={() => archiveGoal(goal)}>{t('Arsipkan', 'Archive')}</Button>
    </div>
  </div>
  <GoalForm {goalId} bind:open={editOpen} />
  <ContributeSheet {goalId} bind:open={payOpen} />
{/if}

<style>
  .gd__hero {
    display: flex;
    align-items: center;
    gap: var(--space-4);
  }
  .gd__side {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
    align-items: flex-start;
  }
  .gd__side :global(.gd__cur) {
    font-size: var(--text-h4-size);
    line-height: var(--text-h4-line);
  }
  .gd__facts {
    margin: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-3);
  }
  .gd__facts div {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .gd__facts dt {
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
  }
  .gd__facts dd {
    margin: 0;
    font-size: var(--text-sm-size);
    font-weight: 500;
  }
  .gd__more {
    display: flex;
    gap: var(--space-2);
  }
</style>
