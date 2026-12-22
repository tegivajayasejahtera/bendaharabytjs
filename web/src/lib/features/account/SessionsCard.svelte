<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { api, ApiError } from '$lib/api/client';
  import Alert from '$lib/ui/Alert.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Spinner from '$lib/ui/Spinner.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { errorText, formatDateTime } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';
  import { sessionDeviceLabel } from './model';

  interface AuthSession {
    id: string;
    current: boolean;
    user_agent: string;
    created_at: string;
    last_used_at: string | null;
    expires_at: string;
  }

  let { refreshKey = 0 }: { refreshKey?: number } = $props();

  let items = $state<AuthSession[]>([]);
  let loading = $state(true);
  let loaded = $state(false);
  let error = $state('');
  let actionError = $state('');
  let notice = $state('');
  let revokingId = $state<string | null>(null);
  let revokingAll = $state(false);
  let loadSeq = 0;
  let lastRefreshKey = 0;

  const others = $derived(items.filter((s) => !s.current));
  const busy = $derived(revokingId !== null || revokingAll);

  function fmt(iso: string | null | undefined): string {
    return iso ? formatDateTime(iso) : '—';
  }

  function shortUa(ua: string): string {
    const s = (ua || '').trim();
    return s.length > 110 ? s.slice(0, 107) + '…' : s;
  }

  async function load(silent = false) {
    const seq = ++loadSeq;
    if (!silent) loading = true;
    error = '';
    try {
      const res = await api<{ items: AuthSession[]; count?: number }>('/auth/sessions');
      if (seq !== loadSeq) return;
      items = Array.isArray(res.items) ? res.items : [];
      loaded = true;
    } catch (e) {
      if (seq !== loadSeq) return;
      error = errorText(e, t('Gagal memuat daftar sesi.', 'Active sessions could not be loaded.'));
    } finally {
      if (seq === loadSeq) loading = false;
    }
  }

  onMount(() => {
    void load();
  });

  // A password change revokes other sessions; reload the list when the parent bumps refreshKey.
  $effect(() => {
    const key = refreshKey;
    if (key === untrack(() => lastRefreshKey)) return;
    lastRefreshKey = key;
    if (key > 0) void load(true);
  });

  async function revokeOne(s: AuthSession) {
    if (busy || s.current) return;
    revokingId = s.id;
    actionError = '';
    notice = '';
    try {
      await api('/auth/sessions/' + encodeURIComponent(s.id), { method: 'DELETE' });
      items = items.filter((x) => x.id !== s.id);
      notice = t('Sesi di perangkat itu sudah berakhir.', 'That device has been signed out.');
      toast(notice, { tone: 'success' });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        actionError = t('Sesi itu sudah tidak aktif.', 'That session is no longer active.');
        await load(true);
      } else {
        actionError = errorText(e, t('Gagal mengakhiri sesi.', 'The session could not be revoked.'));
      }
    } finally {
      revokingId = null;
    }
  }

  async function revokeAll() {
    if (busy || others.length === 0) return;
    revokingAll = true;
    actionError = '';
    notice = '';
    try {
      const res = await api<{ ok: boolean; revoked: number }>('/auth/sessions', { method: 'DELETE' });
      items = items.filter((s) => s.current);
      await load(true);
      notice =
        res.revoked > 0
          ? t(res.revoked + ' sesi di perangkat lain sudah berakhir.', res.revoked + ' other device ' + (res.revoked === 1 ? 'session was' : 'sessions were') + ' signed out.')
          : t('Tidak ada sesi aktif di perangkat lain.', 'No other active device sessions.');
      toast(notice, { tone: 'success' });
    } catch (e) {
      actionError = errorText(e, t('Gagal mengakhiri sesi di perangkat lain.', 'Other device sessions could not be revoked.'));
    } finally {
      revokingAll = false;
    }
  }
</script>

<section class="v3-card v3-card--pad vw-stack" aria-labelledby="acc-sessions-title">
  <div class="acc-sessions__top">
    <div>
      <h2 class="v3-sectitle" id="acc-sessions-title">{t('Sesi aktif', 'Active sessions')}</h2>
      <p class="v3-hint">
        {t(
          'Daftar perangkat yang sedang masuk ke akunmu. Sesi di perangkat ini tetap aktif saat kamu mengakhiri sesi lain.',
          'Devices currently signed in to your account. Signing out other devices does not end the session on this device.'
        )}
      </p>
    </div>
    <Button variant="ghost" size="sm" icon="refresh" loading={loading && loaded} disabled={loading || busy} onclick={() => void load()}>
      {t('Muat ulang', 'Refresh')}
    </Button>
  </div>

  {#if actionError}
    <Alert tone="error" onclose={() => (actionError = '')}>{actionError}</Alert>
  {/if}
  {#if notice}
    <Alert tone="success" onclose={() => (notice = '')}>{notice}</Alert>
  {/if}

  {#if loading && !loaded}
    <div class="acc-loading" role="status" aria-live="polite">
      <Spinner label={t('Memuat sesi', 'Loading sessions')} />
      <span>{t('Memuat sesi…', 'Loading sessions…')}</span>
    </div>
  {:else if error && !loaded}
    <Alert tone="error" title={t('Gagal memuat sesi', 'Could not load sessions')}>{error}</Alert>
    <div class="v3-actions">
      <Button variant="secondary" icon="refresh" disabled={loading} onclick={() => void load()}>{t('Coba lagi', 'Try again')}</Button>
    </div>
  {:else}
    {#if error}<Alert tone="error" onclose={() => (error = '')}>{error}</Alert>{/if}
    {#if items.length === 0}
      <p class="v3-quiet">{t('Tidak ada catatan sesi aktif.', 'No active sessions found.')}</p>
    {:else}
      <ul class="acc-sessions">
        {#each items as s (s.id)}
          <li class="acc-session">
            <span class="acc-session__icon" aria-hidden="true"><Icon name="smartphone" size="sm" /></span>
            <div class="acc-session__body">
              <div class="acc-session__head">
                <span class="acc-session__name">{sessionDeviceLabel(s.user_agent, t)}</span>
                {#if s.current}<Badge tone="success">{t('Perangkat ini', 'This device')}</Badge>{/if}
              </div>
              <dl class="acc-session__meta">
                <div><dt>{t('Masuk', 'Signed in')}</dt><dd>{fmt(s.created_at)}</dd></div>
                <div><dt>{t('Terakhir dipakai', 'Last used')}</dt><dd>{fmt(s.last_used_at)}</dd></div>
                <div><dt>{t('Berlaku sampai', 'Expires')}</dt><dd>{fmt(s.expires_at)}</dd></div>
              </dl>
              {#if s.user_agent}
                <span class="acc-session__ua" title={s.user_agent}>{shortUa(s.user_agent)}</span>
              {:else}
                <span class="acc-session__ua">{t('Tanpa info perangkat', 'No device info')}</span>
              {/if}
            </div>
            {#if !s.current}
              <div class="acc-session__action">
                <Button
                  variant="secondary"
                  size="sm"
                  icon="close"
                  loading={revokingId === s.id}
                  disabled={busy && revokingId !== s.id}
                  onclick={() => void revokeOne(s)}
                  aria-label={t('Akhiri sesi di ' + sessionDeviceLabel(s.user_agent, t), 'Sign out ' + sessionDeviceLabel(s.user_agent, t))}
                >
                  {t('Akhiri sesi', 'Sign out')}
                </Button>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}

    {#if others.length > 0}
      <div class="v3-actions">
        <Button variant="secondary" icon="close" loading={revokingAll} disabled={busy && !revokingAll} onclick={() => void revokeAll()}>
          {t('Akhiri semua sesi di perangkat lain (' + others.length + ')', 'Sign out all other devices (' + others.length + ')')}
        </Button>
      </div>
    {/if}
    <p class="v3-note">
      {t('Sesi di perangkat ini tetap aktif setelah sesi di perangkat lain berakhir.', 'This device stays signed in after other devices are signed out.')}
    </p>
  {/if}
</section>

<style>
  .acc-sessions__top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: var(--space-3);
  }
  .acc-sessions__top > div {
    flex: 1;
    min-width: min(260px, 100%);
  }
  .acc-sessions__top p {
    margin-top: var(--space-1);
  }
  .acc-loading {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-3) 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
  }
  .acc-sessions {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .acc-session {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    padding: var(--space-3);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
    background: var(--color-surface-sunken);
    min-width: 0;
  }
  .acc-session__icon {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: var(--radius-full);
    background: var(--color-accent-subtle);
    color: var(--color-accent-text);
  }
  .acc-session__body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .acc-session__head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .acc-session__name {
    font-size: var(--text-body-size);
    font-weight: 600;
    color: var(--color-text);
    overflow-wrap: anywhere;
  }
  .acc-session__meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-4);
    margin: 0;
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
  }
  .acc-session__meta > div {
    display: flex;
    gap: var(--space-1);
    flex-wrap: wrap;
  }
  .acc-session__meta dt {
    color: var(--color-text-muted);
  }
  .acc-session__meta dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .acc-session__ua {
    display: block;
    font-size: var(--text-caption-size);
    line-height: 1.4;
    color: var(--color-text-muted);
    overflow-wrap: anywhere;
  }
  .acc-session__action {
    flex: none;
    align-self: center;
  }
  @media (max-width: 640px) {
    .acc-session {
      flex-wrap: wrap;
    }
    .acc-session__action {
      width: 100%;
      padding-left: calc(32px + var(--space-3));
    }
  }
</style>
