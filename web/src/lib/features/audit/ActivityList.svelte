<script lang="ts">
  // Synced activity log (migration 004, SPEC amendment A6). Reads ledger.activities (newest first),
  // groups by household-local day and shows who did what in Indonesian.
  // Rows are buttons that open ActivityDetail, which resolves detail.ids (feedback 11, the user, 2026-12-12).
  import { session } from '$lib/stores/session.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Skeleton from '$lib/ui/Skeleton.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import ActivityDetail from './ActivityDetail.svelte';
  import { ACTIVITY_KIND_FALLBACK, ACTIVITY_KIND_META, mixedEntityNames } from './activityDetail';
  import { formatDateRel, relativeTime } from '$lib/i18n/format';
  import { todayIn } from '$domain/date.js';
  import type { Activity } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let limit = $state(50);
  /** Row currently open in the detail sheet. */
  let selected = $state<Activity | null>(null);
  let detailOpen = $state(false);

  const rows = $derived(ledger.activities);
  const meta = (a: Activity) => ACTIVITY_KIND_META[a.kind] ?? ACTIVITY_KIND_FALLBACK;

  /** Household-local calendar day of an ISO timestamp (the log groups by day, not by UTC date). */
  function dayOf(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
    return todayIn(session.tz, d);
  }

  const groups = $derived.by(() => {
    const out: { day: string; label: string; rows: Activity[] }[] = [];
    let shown = 0;
    for (const a of rows) {
      if (shown >= limit) break;
      const day = dayOf(a.created_at);
      let g = out[out.length - 1];
      if (!g || g.day !== day) {
        g = { day, label: formatDateRel(day, session.today), rows: [] };
        out.push(g);
      }
      g.rows.push(a);
      shown++;
    }
    return out;
  });
  const hasMore = $derived(rows.length > limit);

  function who(a: Activity): string {
    return ledger.member(a.created_by)?.display_name ?? t('Anggota', 'Member');
  }
  function extra(a: Activity): string {
    return a.kind === 'mixed' ? mixedEntityNames(a.detail) : '';
  }
  function openDetail(a: Activity) {
    selected = a;
    detailOpen = true;
  }
</script>

{#if !ledger.ready}
  <Skeleton variant="block" /><Skeleton variant="text" /><Skeleton variant="text" />
{:else if !rows.length}
  <EmptyState
    icon="clock" title={t('Belum ada aktivitas', 'No activity yet')}
    body={t('Di sini, Bendahara mencatat apa yang kamu dan pasanganmu ubah. Kamu bisa melihat siapa yang membuat tiap perubahan.', 'Every change you and your partner make is recorded here, so it is always clear who changed what.')}
  />
{:else}
  <div class="bd-page" style="gap:var(--space-4)">
    <div class="bd-card" data-testid="activity-list">
      {#each groups as g (g.day)}
        <div class="bd-group-head" data-testid="activity-day-head" data-date={g.day}>
          <span>{g.label}</span>
          <span>{g.rows.length}</span>
        </div>
        {#each g.rows as a (a.id)}
          <button
            type="button"
            class="bd-item activity-row"
            aria-label={t('Lihat detail aktivitas', 'View activity details')}
            data-testid="activity"
            data-kind={a.kind}
            data-action={a.action}
            onclick={() => openDetail(a)}
          >
            <Disc icon={meta(a).icon} colour={meta(a).colour} />
            <span class="bd-item__body">
              <span class="bd-item__title">{a.summary}</span>
              <span class="bd-item__sub">{who(a)} · {relativeTime(a.created_at)}{extra(a)}</span>
            </span>
            {#if a.kind === 'conflict'}<Badge tone="warning">{t('Konflik', 'Conflict')}</Badge>{/if}
            <Icon name="chevron-right" size="sm" class="bd-item__chev" />
          </button>
        {/each}
      {/each}
    </div>
    <div style="text-align:center">
      {#if hasMore}
        <Button variant="ghost" block onclick={() => (limit += 50)}>{t('Tampilkan lebih banyak', 'Show more')}</Button>
      {:else}
        <p class="bd-caption">{t('Menampilkan ' + rows.length + ' aktivitas terbaru.', 'Showing the latest ' + rows.length + ' activities.')}</p>
      {/if}
    </div>
  </div>
{/if}

<ActivityDetail bind:open={detailOpen} activity={selected} />

<style>
  /* Every row is a real button, so keep the touch target at least 44px (SPEC a11y). */
  .activity-row {
    min-height: var(--bd-touch);
  }
</style>
