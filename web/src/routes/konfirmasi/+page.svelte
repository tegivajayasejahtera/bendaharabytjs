<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { pageTitle } from '$lib/i18n/strings';
  import { session } from '$lib/stores/session.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import { getReview, markSeen as markSeenApi, appreciateTx, type ReviewItem } from '$lib/features/v3-modes/api';
  import { baseCur, money, errorText, initialsOf, shortDate, relDate } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  let threshold = $state(0);
  let items = $state<ReviewItem[]>([]);
  let loading = $state(true);
  let loadError = $state('');
  let busyId = $state('');
  let busyAction = $state<'' | 'seen' | 'appreciate'>('');

  const cur = $derived(baseCur());
  const today = $derived(session.today);

  async function load() {
    loading = true;
    loadError = '';
    try {
      const res = await getReview();
      threshold = res.threshold;
      items = res.items;
    } catch (e) {
      loadError = errorText(e, t('Daftar konfirmasi tidak dapat dimuat.', 'Confirmation list could not be loaded.'));
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();
  });

  function memberName(it: ReviewItem): string {
    return it.member_name || ledger.member(it.member_id)?.display_name || t('Pasangan', 'Partner');
  }

  function amountOf(it: ReviewItem): number {
    return it.base_amount ?? it.amount ?? 0;
  }

  function kindLabel(kind?: string): string {
    if (kind === 'income') return t('Pemasukan', 'Income');
    if (kind === 'expense') return t('Pengeluaran', 'Expense');
    return t('Transaksi', 'Transaction');
  }

  async function markSeen(it: ReviewItem) {
    if (busyId) return;
    busyId = it.id;
    busyAction = 'seen';
    items = items.filter((i) => i.id !== it.id);
    try {
      await markSeenApi(it.id);
      toast(t('Ditandai sudah dilihat.', 'Marked as seen.'), { tone: 'success' });
    } catch (e) {
      items = [...items, it].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      toast(errorText(e, t('Gagal menandai transaksi sebagai sudah dilihat.', 'Failed to mark the transaction.')), { tone: 'error' });
    } finally {
      busyId = '';
      busyAction = '';
    }
  }

  async function appreciate(it: ReviewItem) {
    if (busyId || it.appreciated) return;
    busyId = it.id;
    busyAction = 'appreciate';
    items = items.map((i) => (i.id === it.id ? { ...i, appreciated: true } : i));
    try {
      await appreciateTx(it.id);
      toast(t('Apresiasi terkirim.', 'Appreciation sent.'), { tone: 'success' });
    } catch (e) {
      items = items.map((i) => (i.id === it.id ? it : i));
      toast(errorText(e, t('Gagal mengirim apresiasi.', 'Failed to send appreciation.')), { tone: 'error' });
    } finally {
      busyId = '';
      busyAction = '';
    }
  }
</script>

<svelte:head><title>{pageTitle(t('Konfirmasi', 'Confirmation'))}</title></svelte:head>

<div class="bd-page v3-page">
  <ModeState loading={loading} error={loadError} onretry={load} label={t('Memuat transaksi untuk dikonfirmasi…', 'Loading transactions to confirm…')} />

  {#if !loading && !loadError}
    {#if threshold <= 0}
      <Alert tone="warning" title={t('Konfirmasi transaksi besar belum diatur', 'Large transaction confirmation is not set up yet')}>
        {t('Atur batas nominal di Ruang & anggota. Transaksi pasangan di atas batas itu akan muncul di sini untuk dikonfirmasi.', 'Set the amount threshold in Space & members so your partner\'s transactions above a certain amount appear here for you to confirm.')}
      </Alert>
      <div class="v3-actions">
        <Button variant="primary" icon="settings" href={base + '/ruang'}>{t('Atur di Ruang & anggota', 'Set up in Space & members')}</Button>
      </div>
    {:else}
      <section class="v3-card v3-card--accent" aria-label={t('Tentang konfirmasi', 'About confirmation')}>
        <div class="v3-row" style="flex-wrap:nowrap;align-items:flex-start">
          <Icon name="heart-pulse" />
          <div class="v3-li__body">
            <span class="v3-li__title">{t('Transaksi besar pasanganmu', 'Your partner\'s large transactions')}</span>
            <p class="v3-hint">{t('Transaksi pasangan senilai ', 'Transactions worth ')}<strong>{money(threshold, cur)}</strong>{t(' atau lebih muncul di sini. Setelah melihat transaksi, pilih ', ' or more from your partner appear here. Mark ')}<strong>{t('Sudah kulihat', 'Seen')}</strong>{t(' atau kirim ', ' once you know, or send ')}<strong>{t('Apresiasi', 'Appreciation')}</strong>.</p>
          </div>
        </div>
      </section>

      {#if items.length === 0}
        <EmptyState
          icon="success"
          title={t('Tidak ada konfirmasi tertunda', 'All clear')}
          body={t('Tidak ada transaksi besar yang menunggu konfirmasimu saat ini.', 'No large transactions are waiting for your confirmation right now.')}
        />
      {:else}
        <div class="v3-sechead">
          <h2 class="v3-sectitle">{t('Menunggu konfirmasi', 'Waiting for confirmation')}</h2>
          <Badge tone="accent">{t(items.length + ' transaksi', items.length + ' transactions')}</Badge>
        </div>
        <div class="v3-grid">
          {#each items as it (it.id)}
            {@const busy = busyId === it.id}
            <article class="v3-card">
              <div class="v3-sechead">
                <div class="v3-row" style="flex-wrap:nowrap;min-width:0">
                  <span class="v3-avatar" aria-hidden="true">{initialsOf(memberName(it))}</span>
                  <div style="min-width:0">
                    <span class="v3-li__title">{memberName(it)}</span>
                    <span class="v3-note">{relDate(it.date, today)} · {shortDate(it.date)}</span>
                  </div>
                </div>
                <span class="v3-amount" style="font-size:var(--text-h5-size)">{money(amountOf(it), cur)}</span>
              </div>

              <div class="v3-row">
                <Badge tone={it.kind === 'income' ? 'success' : 'neutral'}>{kindLabel(it.kind)}</Badge>
                {#if it.category_name}
                  <Badge tone="neutral"><Icon name="tag" size="sm" /> {it.category_name}</Badge>
                {/if}
                {#if it.account_name}
                  <Badge tone="neutral"><Icon name="wallet" size="sm" /> {it.account_name}</Badge>
                {/if}
              </div>

              {#if it.note}
                <p class="v3-hint" style="color:var(--color-text)">{it.note}</p>
              {/if}

              <div class="v3-actions">
                <Button
                  variant="primary"
                  icon="check"
                  loading={busy && busyAction === 'seen'}
                  disabled={!!busyId}
                  onclick={() => markSeen(it)}
                >{t('Sudah kulihat', 'Seen')}</Button>
                {#if it.appreciated}
                  <Badge tone="success"><Icon name="heart-pulse" size="sm" /> {t('Sudah diapresiasi', 'Appreciated')}</Badge>
                {:else}
                  <Button
                    variant="secondary"
                    icon="heart-pulse"
                    loading={busy && busyAction === 'appreciate'}
                    disabled={!!busyId}
                    onclick={() => appreciate(it)}
                  >{t('Apresiasi', 'Appreciate')}</Button>
                {/if}
              </div>
            </article>
          {/each}
        </div>
      {/if}
    {/if}
  {/if}
</div>
