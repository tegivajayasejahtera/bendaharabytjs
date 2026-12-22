<script lang="ts">
  // Tappable activity detail (feedback 11, the user, 2026-12-12): the list row only shows the one-line
  // summary, so the sheet resolves the ids in activity.detail against the local ledger and says
  // what was actually done (and marks rows that no longer exist as "sudah dihapus").
  import Sheet from '$lib/ui/Sheet.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { relativeTime } from '$lib/i18n/format';
  import {
    ACTIVITY_KIND_FALLBACK, ACTIVITY_KIND_META, formatActivityStamp, resolveActivityDetail,
    type DetailLookup
  } from './activityDetail';
  import type { Activity } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let { open = $bindable(false), activity = null }: { open?: boolean; activity?: Activity | null } = $props();

  const lookup: DetailLookup = (entity, id) => ledger.get(entity, id);
  const model = $derived(activity ? resolveActivityDetail(activity, lookup) : null);
  const meta = $derived(activity ? (ACTIVITY_KIND_META[activity.kind] ?? ACTIVITY_KIND_FALLBACK) : ACTIVITY_KIND_FALLBACK);
  const who = $derived(activity ? (ledger.member(activity.created_by)?.display_name ?? t('Anggota', 'Member')) : '');
  const stamp = $derived(activity ? formatActivityStamp(activity.created_at, session.tz) : '');
  const rel = $derived(activity ? relativeTime(activity.created_at) : '');
</script>

<Sheet bind:open title={t('Detail aktivitas', 'Activity details')}>
  {#if activity && model}
    <div class="ad" data-testid="activity-detail">
      <div class="ad__head">
        <Disc icon={meta.icon} colour={meta.colour} size="lg" />
        <div class="ad__headtext">
          <p class="ad__summary">{activity.summary}</p>
          <p class="bd-caption">{who} · {rel}</p>
        </div>
        {#if activity.kind === 'conflict'}<Badge tone="warning">{t('Konflik', 'Conflict')}</Badge>{/if}
      </div>

      <div class="bd-card">
        <dl class="facts">
          <dt>{t('Oleh', 'By')}</dt><dd>{who}</dd>
          <dt>{t('Waktu', 'Time')}</dt><dd>{stamp} <span class="bd-muted">({rel})</span></dd>
          <dt>{t('Tindakan', 'Action')}</dt><dd>{model.action}</dd>
          <dt>{t('Jumlah data', 'Records')}</dt><dd>{model.total} {t('data', 'records')}</dd>
        </dl>
      </div>

      {#each model.groups as g (g.entity)}
        {#if g.lines.length}
          <section class="ad__group">
            <h3 class="ad__group-head"><span>{g.label}</span><span class="bd-muted">{g.count}</span></h3>
            <div class="bd-card">
              {#each g.lines as line (line.id)}
                <div class="bd-item" style="cursor:default" data-testid="activity-detail-line" data-entity={g.entity} data-deleted={line.deleted ? '1' : undefined}>
                  <span class="bd-item__body">
                    <span class="bd-item__title ad__line" class:ad__line--deleted={line.deleted}>{line.label}</span>
                  </span>
                </div>
              {/each}
              {#if g.hidden}
                <p class="ad__more">+{g.hidden} {t('lainnya', 'more')}</p>
              {/if}
            </div>
          </section>
        {/if}
      {/each}

      {#if activity.kind === 'conflict' && !model.groups.some((g) => g.lines.length)}
        <p class="bd-muted ad__hint">{t('Rincian konflik ada di halaman Konflik.', 'Conflict details are on the Conflicts page.')}</p>
      {/if}
    </div>
  {/if}
</Sheet>

<style>
  .ad {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .ad__head {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
  }
  .ad__headtext {
    flex: 1;
    min-width: 0;
  }
  .ad__summary {
    margin: 0;
    font-size: var(--text-body-size);
    font-weight: 600;
    line-height: 1.3;
  }
  .ad__headtext .bd-caption {
    margin: var(--space-1) 0 0;
  }
  .ad__group {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .ad__group-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin: 0;
    padding: 0 var(--space-1);
    font-size: var(--text-sm-size);
    font-weight: 600;
    color: var(--color-text-muted);
  }
  .ad__line {
    white-space: normal;
  }
  .ad__line--deleted {
    color: var(--color-text-muted);
    font-style: italic;
  }
  .ad__more {
    margin: 0;
    padding: var(--space-2) var(--space-4);
    border-top: var(--border-width) solid var(--color-border);
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
  }
  .ad__hint {
    margin: 0;
  }
  .facts {
    display: grid;
    grid-template-columns: 110px 1fr;
    margin: 0;
  }
  .facts dt,
  .facts dd {
    margin: 0;
    padding: var(--space-3) var(--space-4);
    border-top: var(--border-width) solid var(--color-border);
  }
  .facts dt {
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
  }
  .facts dt:first-of-type,
  .facts dt:first-of-type + dd {
    border-top: 0;
  }
</style>
