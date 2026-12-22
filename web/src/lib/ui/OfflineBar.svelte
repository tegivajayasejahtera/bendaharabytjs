<script lang="ts">
  // Offline/sync bar for the v3 offline layer: shows connectivity, queue depth and failed ops.
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  import {
    discardOp, getOfflineSnapshot, manualRetry, refreshOfflineStatus, retryOp, startOfflineSync,
    subscribeOfflineStatus, type OfflineSnapshot,
  } from '$lib/features/v3-offline';

  let online = $state(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  let snap = $state<OfflineSnapshot>(getOfflineSnapshot());
  let open = $state(false);
  let root = $state<HTMLElement | null>(null);
  let trigger = $state<HTMLButtonElement | null>(null);
  let busySeq = $state<number | null>(null);
  let retrying = $state(false);

  const uid = Math.random().toString(36).slice(2);
  const panelId = 'offline-panel-' + uid;
  const pending = $derived(snap.pending);
  const failed = $derived(snap.failed);
  const failedOps = $derived(snap.failedOps ?? []);
  const authPaused = $derived(snap.authPaused);
  const visible = $derived(!online || pending > 0 || failed > 0 || (authPaused && pending > 0));

  const RES_LABEL: Record<string, [string, string]> = {
    schedule: ['Jadwal', 'Schedule'],
    journal: ['Jurnal', 'Journal'],
    info: ['Info', 'Info'],
    simulation: ['Simulasi', 'Simulation'],
    review: ['Konfirmasi', 'Confirmation'],
    approval: ['Persetujuan', 'Approval'],
    prive: ['Prive', 'Prive'],
    space: ['Ruang', 'Space'],
    member: ['Anggota', 'Member'],
    invite: ['Undangan', 'Invite'],
    asset: ['Aset', 'Asset'],
    investment: ['Investasi', 'Investment'],
    trade: ['Transaksi investasi', 'Investment trade'],
    targets: ['Target alokasi', 'Allocation target'],
    dca: ['Rencana DCA', 'DCA plan'],
  };
  const ACT_LABEL: Record<string, [string, string]> = {
    create: ['tambah', 'add'],
    update: ['ubah', 'edit'],
    delete: ['hapus', 'delete'],
    approve: ['setujui', 'approve'],
    reject: ['tolak', 'reject'],
    seen: ['tandai', 'mark'],
    appreciate: ['apresiasi', 'appreciate'],
    link: ['hubungkan', 'link'],
    transfer: ['transfer', 'transfer'],
    revoke: ['cabut', 'revoke'],
    remove: ['keluarkan', 'remove'],
  };

  function opTitle(kind: string): string {
    const [res, act] = String(kind || '').split('.');
    const r = RES_LABEL[res] ?? [res || 'Perubahan', res || 'Change'];
    const a = ACT_LABEL[act] ?? [act || 'ubah', act || 'change'];
    return t(r[0] + ' · ' + a[0], r[1] + ' · ' + a[1]);
  }

  async function retryAll() {
    if (retrying) return;
    retrying = true;
    try { await manualRetry(); } catch { /* snapshot reflects the latest state */ } finally { retrying = false; }
  }
  async function retryOne(seq: number) {
    if (busySeq !== null) return;
    busySeq = seq;
    try { await retryOp(seq); } catch { /* snapshot reflects the latest state */ } finally { busySeq = null; }
  }
  async function discardOne(seq: number) {
    if (busySeq !== null) return;
    busySeq = seq;
    try { await discardOp(seq); } catch { /* snapshot reflects the latest state */ } finally { busySeq = null; }
  }

  onMount(() => {
    online = navigator.onLine !== false;
    const unsub = subscribeOfflineStatus((s) => { snap = s; });
    void refreshOfflineStatus();
    startOfflineSync();
    const onOnline = () => { online = true; void refreshOfflineStatus(); };
    const onOffline = () => { online = false; void refreshOfflineStatus(); };
    const onWipe = () => { open = false; void refreshOfflineStatus(); };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('bd:local-wipe', onWipe);
    return () => {
      unsub();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('bd:local-wipe', onWipe);
    };
  });

  $effect(() => {
    if (open && failedOps.length === 0) open = false;
  });

  $effect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (root && !root.contains(e.target as Node)) open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      open = false;
      trigger?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  });
</script>

{#if visible}
  <div class="bd-offline" class:bd-offline--offline={!online} data-testid="offline-bar" bind:this={root}>
    <div class="bd-offline__inner">
      <span class="bd-offline__lead" role="status" aria-live="polite">
        <Icon name={online ? (failed > 0 ? 'error' : 'refresh') : 'cloud-off'} size="sm" />
        <span class="bd-offline__state">
          {#if !online}
            {t('Tidak terhubung', 'Offline')}
          {:else if authPaused}
            {t('Sesi berakhir', 'Session expired')}
          {:else if pending > 0 && snap.syncing}
            {t('Mengirim perubahan…', 'Sending queue…')}
          {:else if pending > 0}
            {t('Perubahan belum dikirim', 'Offline queue')}
          {:else}
            {t('Gagal mengirim perubahan', 'Failed queue')}
          {/if}
        </span>
        {#if pending > 0}
          <span class="bd-offline__count" data-testid="offline-pending">{t(pending + ' menunggu dikirim', pending + ' queued')}</span>
        {/if}
      </span>
      {#if failed > 0}
        <button
          type="button"
          class="bd-offline__btn bd-offline__btn--failed"
          bind:this={trigger}
          aria-haspopup="true"
          aria-expanded={open}
          aria-controls={panelId}
          data-testid="offline-failed"
          onclick={() => (open = !open)}
        >
          <Icon name="error" size="sm" />
          <span>{t(failed + ' gagal dikirim', failed + ' failed')}</span>
          <Icon name="chevron-down" size="sm" class={open ? 'bd-offline__chev--open' : ''} />
        </button>
      {/if}
      {#if !online}
        <span class="bd-offline__hint">{t('Tersimpan di perangkat ini', 'Saved on this device')}</span>
      {/if}
      <span class="bd-offline__spacer"></span>
      {#if online && (pending > 0 || failed > 0 || authPaused)}
        <button
          type="button"
          class="bd-offline__btn bd-offline__btn--retry"
          onclick={retryAll}
          disabled={retrying}
          aria-busy={retrying}
          data-testid="offline-retry"
        >
          <Icon name="refresh" size="sm" />
          <span>{retrying ? t('Mengirim…', 'Sending…') : t('Coba lagi', 'Retry')}</span>
        </button>
      {/if}
    </div>

    {#if open && failedOps.length > 0}
      <div class="bd-offline__panel" id={panelId} role="region" aria-label={t('Perubahan yang gagal dikirim', 'Failed send queue')}>
        <p class="bd-offline__panel-title">{t('Perubahan yang gagal dikirim', 'Changes that failed to send')}</p>
        <p class="bd-offline__panel-hint">{t('Kirim ulang atau buang perubahan. Perubahan yang dibuang tidak bisa dipulihkan.', 'Retry or discard. Discarded changes cannot be restored.')}</p>
        <ul class="bd-offline__list">
          {#each failedOps as op (op.seq)}
            <li class="bd-offline__item">
              <div class="bd-offline__item-body">
                <span class="bd-offline__item-title">{opTitle(op.kind)}</span>
                {#if op.error?.message}<span class="bd-offline__err">{op.error.message}</span>{/if}
              </div>
              <div class="bd-offline__item-actions">
                <button
                  type="button"
                  class="bd-offline__btn"
                  onclick={() => retryOne(op.seq)}
                  disabled={busySeq !== null || retrying}
                  aria-label={t('Kirim ulang: ' + opTitle(op.kind), 'Retry ' + opTitle(op.kind))}
                >{t('Kirim ulang', 'Retry')}</button>
                <button
                  type="button"
                  class="bd-offline__btn bd-offline__btn--discard"
                  onclick={() => discardOne(op.seq)}
                  disabled={busySeq !== null || retrying}
                  aria-label={t('Buang perubahan: ' + opTitle(op.kind), 'Discard ' + opTitle(op.kind))}
                >{t('Buang perubahan', 'Discard')}</button>
              </div>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>
{/if}

<style>
  .bd-offline {
    position: relative;
    z-index: 15;
    border-bottom: var(--border-width) solid var(--color-border);
    background: var(--color-surface-raised);
    color: var(--color-text);
    font-size: var(--text-sm-size);
    line-height: var(--text-sm-line);
  }
  .bd-offline--offline {
    background: var(--color-warning-bg);
    border-bottom-color: color-mix(in srgb, var(--color-warning) 40%, var(--color-border));
  }
  .bd-offline__inner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    min-height: 40px;
    padding: var(--space-2) var(--space-4);
  }
  .bd-offline__lead {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    font-weight: 600;
  }
  .bd-offline__state {
    white-space: nowrap;
  }
  .bd-offline__count {
    display: inline-flex;
    align-items: center;
    padding: 1px var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-full);
    background: var(--color-surface);
    font-size: var(--text-caption-size);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  .bd-offline__hint {
    color: var(--color-text-muted);
    font-size: var(--text-caption-size);
    min-width: 0;
  }
  .bd-offline__spacer {
    flex: 1 1 auto;
  }
  .bd-offline__btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    min-height: 34px;
    padding: 0 var(--space-3);
    border: var(--border-width) solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-text);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }
  .bd-offline__btn:hover:not(:disabled) {
    background: var(--color-surface-sunken);
  }
  .bd-offline__btn:focus-visible {
    outline: var(--focus-width) solid var(--color-focus-ring);
    outline-offset: var(--focus-offset);
  }
  .bd-offline__btn:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .bd-offline__btn--failed {
    border-color: color-mix(in srgb, var(--color-error) 45%, var(--color-border));
    background: var(--color-error-bg);
    color: var(--color-error-text);
  }
  .bd-offline__btn--discard {
    color: var(--color-error-text);
  }
  :global(.bd-offline__chev--open) {
    transform: rotate(180deg);
  }
  .bd-offline__panel {
    position: absolute;
    top: calc(100% + var(--space-1));
    right: var(--space-4);
    z-index: 35;
    width: min(400px, calc(100vw - 2 * var(--space-4)));
    max-height: min(60vh, 420px);
    overflow-y: auto;
    padding: var(--space-3);
    background: var(--color-surface-raised);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md);
  }
  .bd-offline__panel-title {
    margin: 0 0 var(--space-1);
    font-weight: 600;
  }
  .bd-offline__panel-hint {
    margin: 0 0 var(--space-3);
    color: var(--color-text-muted);
    font-size: var(--text-caption-size);
  }
  .bd-offline__list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .bd-offline__item {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
  }
  .bd-offline__item-body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 120px;
    flex: 1 1 160px;
  }
  .bd-offline__item-title {
    font-weight: 600;
  }
  .bd-offline__err {
    color: var(--color-error-text);
    font-size: var(--text-caption-size);
    overflow-wrap: anywhere;
  }
  .bd-offline__item-actions {
    display: inline-flex;
    gap: var(--space-1);
    flex: none;
  }
  @media (pointer: coarse) {
    .bd-offline__btn {
      min-height: var(--bd-touch);
    }
  }
  @media (max-width: 1023px) {
    .bd-offline__inner {
      padding: var(--space-2);
    }
    .bd-offline__panel {
      left: var(--space-2);
      right: var(--space-2);
      width: auto;
    }
  }
</style>
