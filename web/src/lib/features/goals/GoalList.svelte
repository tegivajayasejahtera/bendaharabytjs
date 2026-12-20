<script lang="ts">
  import { base } from '$app/paths';
  import { onMount } from 'svelte';
  import Meter from '$lib/ui/Meter.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import GoalForm from './GoalForm.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { goalProgress } from '$lib/stores/selectors';
  import { startFeatureWatchers } from '$lib/features/dashboard/watchers.svelte';
  import { formatCompact, formatMonth } from '$lib/i18n/format';
  import { flyIn, stagger } from '$lib/motion/transitions';
  import { t } from '$lib/i18n/lang.svelte';

  onMount(() => {
    startFeatureWatchers();
  });
  let formOpen = $state(false);
  const goals = $derived(ledger.goals.filter((g) => !g.archived));
</script>

{#if goals.length === 0}
  <EmptyState icon="target" title={t('Belum ada tujuan tabungan', 'No savings goals yet')} body={t('Beri nama dan target; Bendahara menghitung berapa per bulan.', 'Give it a name and target; Bendahara works out how much per month.')} actionLabel={t('Tambah tujuan', 'Add goal')} onaction={() => (formOpen = true)} />
{:else}
  <div class="bd-page">
    <div class="bd-card" data-testid="goal-list">
      {#each goals as g, n (g.id)}
        {@const p = goalProgress(g.id)}
        <a class="bd-item gl__row" href="{base}/tujuan/{g.id}" in:flyIn={{ y: 8, delay: stagger(n) }}>
          <Disc icon={g.icon} colour={g.colour} />
          <span class="bd-item__body" style="gap:6px">
            <span class="bd-item__title">{g.name}</span>
            {#if p}
              <Meter value={p.current} max={g.target_amount} status={p.reached ? 'ok' : p.onTrack ? 'accent' : 'warn'} label={t('Kemajuan ' + g.name, 'Progress for ' + g.name)} />
              <span class="bd-item__sub bd-num">{formatCompact(p.current)} {t('dari', 'of')} {formatCompact(g.target_amount)} ({Math.round(p.pct * 100)}%)</span>
              <span class="gl__proj">
                {#if p.reached}
                  <Badge tone="success">{t('Tercapai', 'Reached')}</Badge>
                {:else if g.target_date && !p.onTrack}
                  <Badge tone="warning">{t('Perlu ', 'Need ')}{formatCompact(p.neededPerMonth ?? 0)}{t('/bln agar tepat waktu', '/mo to stay on track')}</Badge>
                {:else if p.projectedDate}
                  <span class="bd-caption">{t('Tercapai sekitar', 'Reached around')} {formatMonth(p.projectedDate.slice(0, 7))}</span>
                {:else}
                  <span class="bd-caption">{t('Mulai menabung untuk melihat perkiraan', 'Start saving to see a projection')}</span>
                {/if}
              </span>
            {/if}
          </span>
          <Icon name="chevron-right" size="sm" class="bd-item__chev" />
        </a>
      {/each}
    </div>
    <Button icon="plus" onclick={() => (formOpen = true)}>{t('Tambah tujuan', 'Add goal')}</Button>
  </div>
{/if}
<GoalForm bind:open={formOpen} />

<style>
  .gl__row {
    padding-top: var(--space-3);
    padding-bottom: var(--space-3);
  }
  .gl__proj {
    display: flex;
  }
</style>