<script lang="ts">
  // Header sync status (SPEC §6.4). Replaces the old link to /lainnya (2026-12-11): the dot no
  // longer navigates, tapping it opens a small status popover instead. The button keeps
  // data-testid="sync-status" and the queued badge keeps data-testid="sync-queued".
  import { syncStatus } from '$lib/sync/status.svelte';
  import { relativeTime } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  const LABELS: Record<string, string> = {
    idle: 'Sudah disinkronkan',
    syncing: 'Menyinkronkan',
    offline: 'Tidak terhubung',
    error: 'Sinkronisasi gagal',
    auth: 'Sesi berakhir'
  };
  const LABELS_EN: Record<string, string> = {
    idle: 'Synced',
    syncing: 'Syncing',
    offline: 'Offline',
    error: 'Sync error',
    auth: 'Session expired'
  };
  function stateLabel(state: string): string {
    return t(LABELS[state] ?? LABELS.idle, LABELS_EN[state] ?? LABELS_EN.idle);
  }

  let open = $state(false);
  let root = $state<HTMLElement | null>(null);
  let btn = $state<HTMLButtonElement | null>(null);
  const uid = Math.random().toString(36).slice(2);
  const panelId = 'sync-panel-' + uid;

  const label = $derived(stateLabel(syncStatus.state));
  const last = $derived(relativeTime(syncStatus.lastOkAt));
  // Fallback for anything that cannot open the popover (and a hint on hover).
  const summary = $derived(
    label + t(' · Sinkronisasi terakhir: ', ' · last synced ') + last
      + (syncStatus.queued > 0 ? t(' · ' + syncStatus.queued + ' catatan menunggu dikirim', ' · ' + syncStatus.queued + ' queued') : '')
  );

  $effect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (root && !root.contains(e.target as Node)) open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      open = false;
      btn?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  });
</script>

<span class="si" bind:this={root}>
  <button
    type="button"
    class="si__btn"
    bind:this={btn}
    aria-label={t('Status sinkronisasi: ', 'Sync status: ') + label}
    aria-expanded={open}
    aria-controls={panelId}
    title={summary}
    data-testid="sync-status"
    onclick={() => (open = !open)}
  >
    {#if syncStatus.queued > 0}<span class="bd-caption" data-testid="sync-queued">{t(syncStatus.queued + ' catatan menunggu dikirim', syncStatus.queued + ' queued')}</span>{/if}
    <span class="bd-dot bd-dot--{syncStatus.state}"></span>
  </button>

  {#if open}
    <div class="si__panel" id={panelId} role="group" aria-label={t('Rincian sinkronisasi', 'Sync details')}>
      <ul class="si__list">
        <li><span>{t('Status', 'Status')}</span><strong>{label}</strong></li>
        <li><span>{t('Sinkronisasi terakhir', 'Last synced')}</span><strong>{last}</strong></li>
        {#if syncStatus.queued > 0}<li><span>{t('Menunggu dikirim', 'Waiting to send')}</span><strong>{t(syncStatus.queued + ' catatan', syncStatus.queued + (syncStatus.queued === 1 ? ' record' : ' records'))}</strong></li>{/if}
        {#if syncStatus.conflicts > 0}<li><span>{t('Konflik', 'Conflicts')}</span><strong>{t(syncStatus.conflicts + ' perubahan perlu ditinjau', syncStatus.conflicts + (syncStatus.conflicts === 1 ? ' needs review' : ' need review'))}</strong></li>{/if}
        {#if syncStatus.lastError}<li class="si__err"><span>{t('Kesalahan terakhir', 'Last error')}</span><strong>{syncStatus.lastError}</strong></li>{/if}
      </ul>
    </div>
  {/if}
</span>

<style>
  .si {
    position: relative;
    display: inline-flex;
    align-items: center;
    flex: none;
  }
  .si__btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    min-width: var(--bd-touch);
    min-height: var(--bd-touch);
    padding: 0 var(--space-1);
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--color-text-muted);
    cursor: pointer;
  }
  .si__btn:hover,
  .si__btn[aria-expanded="true"] {
    color: var(--color-text);
  }
  .si__panel {
    position: absolute;
    top: calc(100% + var(--space-1));
    right: 0;
    z-index: 40;
    width: min(260px, calc(100vw - 2 * var(--space-4)));
    padding: var(--space-3);
    background: var(--color-surface-raised);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md);
  }
  .si__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--text-sm-size);
    line-height: var(--text-sm-line);
  }
  .si__list li {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-3);
  }
  .si__list span {
    color: var(--color-text-muted);
  }
  .si__list strong {
    font-weight: 600;
    text-align: right;
    overflow-wrap: anywhere;
  }
  .si__err strong {
    color: var(--color-error-text);
  }
</style>
