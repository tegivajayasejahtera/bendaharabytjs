<script lang="ts">
  import { base } from '$app/paths';
  import Meter from '$lib/ui/Meter.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { goalProgress } from '$lib/stores/selectors';
  import { formatMoney, formatCompact } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  const rows = $derived(
    ledger.goals
      .filter((g) => !g.archived)
      .map((g) => ({ g, p: goalProgress(g.id)! }))
      .filter((x) => x.p && !x.p.reached)
      .sort((a, b) => Number(a.p.onTrack) - Number(b.p.onTrack) || b.p.pct - a.p.pct)
      .slice(0, 2)
  );
</script>

{#if rows.length}
  <section aria-label={t('Target tabungan', 'Savings goals')} class="gp">
    <div class="gp__head">
      <h2 class="bd-section-title">{t('Target', 'Goals')}</h2>
      <a class="gp__all" href="{base}/tujuan">{t('Lihat semua', 'View all')}</a>
    </div>
    <div class="bd-card">
      {#each rows as r (r.g.id)}
        <a class="bd-item gp__row" href="{base}/tujuan/{r.g.id}">
          <Disc icon={r.g.icon} colour={r.g.colour} />
          <span class="bd-item__body" style="gap:6px">
            <span class="bd-item__title">{r.g.name}</span>
            <Meter value={r.p.current} max={r.g.target_amount} status={r.p.onTrack ? 'ok' : 'warn'} label={t('Kemajuan ', 'Progress: ') + r.g.name} />
            <span class="bd-item__sub bd-num">
              {formatCompact(r.p.current)} {t('dari', 'of')} {formatCompact(r.g.target_amount)}{r.p.neededPerMonth != null && !r.p.onTrack ? ' · ' + t('perlu ', 'need ') + formatCompact(r.p.neededPerMonth) + t(' per bulan', '/mo') : ''}
            </span>
          </span>
          <Icon name="chevron-right" size="sm" class="bd-item__chev" />
        </a>
      {/each}
    </div>
  </section>
{/if}

<style>
  .gp__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: var(--space-2);
  }
  .gp__all {
    font-size: var(--text-sm-size);
    color: var(--color-accent-text);
    min-height: var(--bd-touch);
    display: inline-flex;
    align-items: center;
  }
  .gp__row {
    padding-top: var(--space-3);
    padding-bottom: var(--space-3);
  }
</style>
