<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import '$lib/features/notifications/notifications.css';
  import { base } from '$app/paths';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import { pageTitle } from '$lib/i18n/strings';
  import { formatDate, formatMoney } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { ApiError } from '$lib/api/client';
  import { errorText, formatDateTimeShort } from '$lib/features/v3-modes/shared';
  import {
    getReminders, getPushConfig, subscribePush, unsubscribePush, sendTestPush,
    type PushConfig
  } from '$lib/features/notifications/api';
  import {
    groupReminders, reminderDayState, readCachedReminders, writeCachedReminders,
    urlBase64ToUint8Array, pushSupportStatus,
    type ReminderItem, type ReminderKind, type PushSupport
  } from '$lib/features/notifications/helpers';

  // ------------------------------------------------------------ reminders

  let reminders = $state<ReminderItem[]>([]);
  let generatedAt = $state('');
  let loading = $state(true);
  let refreshing = $state(false);
  let loadError = $state('');
  let stale = $state(false);
  let updatedAt = $state('');
  let lastSpace = '';
  let reqSeq = 0;

  const baseCur = $derived(session.me?.ledger.base_currency ?? 'IDR');
  const groups = $derived(groupReminders(reminders));
  const total = $derived(reminders.length);
  const overdueCount = $derived(reminders.filter((it) => reminderDayState(it) === 'overdue').length);
  const todayCount = $derived(reminders.filter((it) => reminderDayState(it) === 'today').length);

  const KIND_LABEL: Record<ReminderKind, [string, string]> = {
    bill: ['Tagihan', 'Bills'],
    schedule: ['Jadwal', 'Schedule'],
    dca: ['DCA', 'DCA'],
    approval: ['Persetujuan', 'Approvals']
  };
  const KIND_ICON: Record<ReminderKind, string> = {
    bill: 'repeat', schedule: 'calendar', dca: 'trending-up', approval: 'checklist'
  };
  function kindLabel(kind: ReminderKind): string {
    const l = KIND_LABEL[kind];
    return t(l[0], l[1]);
  }

  function moneyText(amount: unknown, currency?: unknown): string {
    const n = Number(amount);
    if (!Number.isFinite(n)) return '';
    return formatMoney(n, typeof currency === 'string' && currency ? currency : baseCur);
  }

  function itemTitle(it: ReminderItem): string {
    if (it.title) return it.title;
    if (it.kind === 'approval') return t('Transaksi menunggu persetujuan', 'Transaction awaiting approval');
    if (it.kind === 'bill') return t('Tagihan', 'Bill');
    if (it.kind === 'schedule') return t('Agenda', 'Schedule');
    return t('Rencana DCA', 'DCA plan');
  }

  function itemSubtitle(it: ReminderItem): string {
    const parts: string[] = [];
    if (it.kind === 'bill') {
      parts.push(it.subtype === 'card'
        ? t('Kartu kredit', 'Credit card')
        : it.subtype === 'loan'
          ? t('Cicilan pinjaman', 'Loan installment')
          : t('Tagihan rutin', 'Recurring bill'));
      if (it.amount != null) parts.push(moneyText(it.amount, it.currency));
      if (it.group) parts.push(String(it.group).toUpperCase());
    } else if (it.kind === 'schedule') {
      const time = it.start_time
        ? (it.end_time ? it.start_time + '–' + it.end_time : String(it.start_time))
        : t('Sepanjang hari', 'All day');
      parts.push(time);
      if (it.member_name) parts.push(t('Penanggung jawab', 'PIC') + ': ' + String(it.member_name));
      if (typeof it.estimated_amount === 'number' && it.estimated_amount > 0) parts.push(moneyText(it.estimated_amount, it.currency));
    } else if (it.kind === 'dca') {
      if (it.amount != null) parts.push(moneyText(it.amount, it.currency));
      parts.push(it.subtype === 'weekly' ? t('Mingguan', 'Weekly') : t('Bulanan', 'Monthly'));
    } else if (it.kind === 'approval') {
      if (it.amount != null) parts.push(moneyText(it.amount, it.currency));
      if (it.member_name) parts.push(String(it.member_name));
      if (it.category_name) parts.push(String(it.category_name));
    }
    return parts.join(' · ');
  }

  function dayLabel(it: ReminderItem): string {
    const d = it.days_left;
    if (it.kind === 'approval') return t('Menunggu persetujuan', 'Pending');
    if (d < 0) return t('Terlambat ' + (-d) + ' hari', 'Overdue ' + (-d) + 'd');
    if (d === 0) return t('Hari ini', 'Today');
    if (d === 1) return t('Besok', 'Tomorrow');
    return t(d + ' hari lagi', 'In ' + d + 'd');
  }

  function dayTone(it: ReminderItem): 'neutral' | 'accent' | 'success' | 'warning' | 'error' {
    const s = reminderDayState(it);
    if (s === 'overdue') return 'error';
    if (s === 'today') return 'warning';
    if (s === 'pending') return 'accent';
    return 'neutral';
  }

  function itemDateText(it: ReminderItem): string {
    return formatDate(it.date, { weekday: true, short: it.date.slice(0, 4) === session.today.slice(0, 4) });
  }

  function linkLabel(it: ReminderItem): string {
    if (it.kind === 'bill') return t('Lihat tagihan', 'View bills');
    if (it.kind === 'schedule') return t('Lihat jadwal', 'View schedule');
    if (it.kind === 'dca') return t('Lihat aset', 'View assets');
    return t('Tinjau', 'Review');
  }

  async function load(manual = false) {
    const spaceId = session.ledgerId;
    if (!spaceId) return;
    const seq = ++reqSeq;
    if (manual) refreshing = true; else loading = true;
    loadError = '';
    try {
      const res = await getReminders();
      if (seq !== reqSeq) return;
      const items = Array.isArray(res.items) ? res.items : [];
      reminders = items;
      generatedAt = res.generated_at || '';
      stale = false;
      loadError = '';
      const cached = writeCachedReminders(spaceId, { items, generated_at: generatedAt });
      updatedAt = cached?.cached_at || new Date().toISOString();
    } catch (e) {
      if (seq !== reqSeq) return;
      const cached = readCachedReminders(spaceId);
      if (cached) {
        reminders = cached.items;
        generatedAt = cached.generated_at;
        updatedAt = cached.cached_at;
        stale = true;
        loadError = '';
      } else {
        reminders = [];
        generatedAt = '';
        stale = false;
        loadError = errorText(e, t('Pengingat tidak dapat dimuat.', 'Reminders could not be loaded.'));
      }
    } finally {
      if (seq === reqSeq) {
        loading = false;
        refreshing = false;
      }
    }
  }

  async function refreshReminders() {
    await load(true);
    if (!loadError && !stale) toast(t('Pengingat diperbarui.', 'Reminders refreshed.'), { tone: 'success' });
  }

  // ------------------------------------------------------------ push

  let pushConfig = $state<PushConfig | null>(null);
  let pushConfigError = $state('');
  let pushLoaded = $state(false);
  let support = $state<PushSupport>({ supported: false, canRequest: false, reason: 'unsupported' });
  let permission = $state<'default' | 'granted' | 'denied' | 'unsupported'>('default');
  let subscribed = $state(false);
  let pushBusy = $state<'' | 'enable' | 'disable' | 'test'>('');
  let pushError = $state('');
  let pushStatus = $state('');

  function readPushEnv() {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
    const hasSw = 'serviceWorker' in navigator;
    const hasPush = typeof PushManager !== 'undefined';
    const hasNotif = typeof Notification !== 'undefined';
    permission = hasNotif ? Notification.permission : 'unsupported';
    const standalone = (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches)
      || (navigator as unknown as { standalone?: boolean }).standalone === true;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent || '');
    support = pushSupportStatus({
      serviceWorker: hasSw,
      pushManager: hasPush,
      notification: hasNotif,
      permission: hasNotif ? Notification.permission : 'unsupported',
      secureContext: window.isSecureContext !== false,
      standalone,
      ios
    });
  }

  function permissionLabel(): string {
    if (permission === 'granted') return t('Izin diberikan', 'Permission granted');
    if (permission === 'denied') return t('Izin ditolak', 'Permission denied');
    if (permission === 'default') return t('Izin belum diminta', 'Permission not asked');
    return t('Izin tidak tersedia', 'Permission unavailable');
  }

  function permissionTone(): 'neutral' | 'accent' | 'success' | 'warning' | 'error' {
    if (permission === 'granted') return 'success';
    if (permission === 'denied') return 'error';
    if (permission === 'default') return 'warning';
    return 'neutral';
  }

  function unsupportedText(): string {
    if (support.reason === 'insecure') return t('Notifikasi push memerlukan HTTPS.', 'Push notifications require HTTPS.');
    if (support.reason === 'ios_install') {
      return t(
        'Di iPhone/iPad (iOS 16.4+), tambahkan aplikasi ke Layar Utama. Lalu buka dari ikon aplikasi.',
        'On iPhone/iPad, install the app to the Home Screen first (iOS 16.4+), then open it from the app icon.'
      );
    }
    return t('Peramban ini tidak mendukung notifikasi push.', 'This browser does not support push notifications.');
  }

  function pushErrorText(e: unknown, fallback: string): string {
    if (e instanceof ApiError) {
      if (e.code === 'push_not_configured') return t('Admin server belum mengatur notifikasi push.', 'Push notifications are not configured by the server admin.');
      if (e.code === 'no_subscriptions') return t('Belum ada perangkat yang berlangganan notifikasi di ruang ini.', 'No device is subscribed in this space yet.');
      if (e.code === 'rate_limited') return t('Terlalu banyak percobaan. Tunggu sebentar. Lalu coba lagi.', 'Too often. Try again in a moment.');
    }
    return errorText(e, fallback);
  }

  async function withTimeout<T>(p: Promise<T>, ms = 4000): Promise<T> {
    return await Promise.race([
      p,
      new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
    ]);
  }

  async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
    try {
      const existing = await navigator.serviceWorker.getRegistration(base + '/');
      if (existing) return existing;
      return await withTimeout(navigator.serviceWorker.ready, 4000);
    } catch {
      return null;
    }
  }

  async function checkSubscription() {
    if (!support.supported) {
      subscribed = false;
      return;
    }
    try {
      const reg = await getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      subscribed = !!sub;
    } catch {
      subscribed = false;
    }
  }

  async function loadPushConfig() {
    pushConfigError = '';
    pushError = '';
    pushStatus = '';
    readPushEnv();
    try {
      pushConfig = await getPushConfig();
    } catch (e) {
      pushConfig = null;
      pushConfigError = errorText(e, t('Status notifikasi tidak dapat dimuat.', 'Notification status could not be loaded.'));
    } finally {
      pushLoaded = true;
    }
    await checkSubscription();
  }

  async function enablePush() {
    if (pushBusy) return;
    pushError = '';
    pushStatus = '';
    if (!pushConfig?.push_enabled || !pushConfig.public_key) {
      pushError = t('Admin server belum mengatur notifikasi push.', 'Push notifications are not configured by the server admin.');
      return;
    }
    if (!support.supported) {
      pushError = unsupportedText();
      return;
    }
    pushBusy = 'enable';
    try {
      const perm = await Notification.requestPermission();
      readPushEnv();
      if (perm !== 'granted') {
        pushError = t(
          'Izin notifikasi ditolak. Izinkan notifikasi di pengaturan peramban atau perangkat. Lalu coba lagi.',
          'Notification permission was denied. Allow it in browser or device settings, then try again.'
        );
        return;
      }
      const reg = await getRegistration();
      if (!reg) {
        throw new Error(t('Service worker belum siap. Muat ulang halaman. Lalu coba lagi.', 'The service worker is not ready yet. Reload the page and try again.'));
      }
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(pushConfig.public_key) as unknown as BufferSource
        });
      }
      const json = sub.toJSON() as { keys?: { p256dh?: string; auth?: string } };
      const keys = json.keys;
      if (!sub.endpoint || !keys?.p256dh || !keys?.auth) {
        throw new Error(t('Data langganan notifikasi perangkat tidak lengkap.', 'Incomplete device subscription data.'));
      }
      await subscribePush({ endpoint: sub.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } });
      subscribed = true;
      pushStatus = t('Notifikasi diaktifkan untuk perangkat ini.', 'Notifications are enabled on this device.');
      toast(pushStatus, { tone: 'success' });
    } catch (e) {
      pushError = pushErrorText(e, t('Notifikasi gagal diaktifkan.', 'Could not enable notifications.'));
    } finally {
      pushBusy = '';
    }
  }

  async function disablePush() {
    if (pushBusy) return;
    pushError = '';
    pushStatus = '';
    pushBusy = 'disable';
    try {
      const reg = await getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        try {
          await unsubscribePush(sub.endpoint);
        } catch {
          /* still remove the browser subscription */
        }
      }
      if (sub) {
        try {
          await sub.unsubscribe();
        } catch {
          /* ignore */
        }
      }
      subscribed = false;
      pushStatus = t('Notifikasi dimatikan di perangkat ini.', 'Notifications are turned off on this device.');
      toast(pushStatus, { tone: 'success' });
    } catch (e) {
      pushError = pushErrorText(e, t('Notifikasi gagal dimatikan.', 'Could not turn off notifications.'));
    } finally {
      pushBusy = '';
    }
  }

  async function testPush() {
    if (pushBusy) return;
    pushError = '';
    pushStatus = '';
    pushBusy = 'test';
    try {
      const res = await sendTestPush();
      if (res.sent > 0) {
        pushStatus = t(
          'Notifikasi uji terkirim ke ' + res.sent + ' perangkat.',
          'Test notification sent to ' + res.sent + ' device' + (res.sent === 1 ? '' : 's') + '.'
        );
        toast(pushStatus, { tone: 'success' });
      } else if (res.pruned > 0) {
        subscribed = false;
        pushError = t(
          'Langganan notifikasi perangkat kedaluwarsa dan sudah dihapus. Aktifkan kembali notifikasi.',
          'This device subscription expired and was removed. Enable notifications again.'
        );
      } else {
        pushError = t('Notifikasi uji gagal dikirim. Coba lagi nanti.', 'The test notification could not be sent. Try again later.');
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === 'no_subscriptions') subscribed = false;
      pushError = pushErrorText(e, t('Notifikasi uji gagal dikirim.', 'Could not send the test notification.'));
    } finally {
      pushBusy = '';
    }
  }

  // Reload reminders + push state when the active space changes (and on first mount).
  $effect(() => {
    const id = session.ledgerId;
    if (!id || id === lastSpace) return;
    lastSpace = id;
    void load();
    void loadPushConfig();
  });
</script>

<svelte:head><title>{pageTitle(t('Pengingat', 'Reminders'))}</title></svelte:head>
<BackHeader title={t('Pengingat', 'Reminders')} back="/lainnya" />

<div class="bd-page rm-page">
  <div class="v3-spread">
    <p class="v3-hint">{t('Tagihan, agenda, rencana DCA, dan persetujuan yang perlu perhatian di ruang ini.', 'Bills, schedule, DCA plans, and approvals that need attention in this space.')}</p>
    <Button variant="secondary" icon="refresh" loading={refreshing} disabled={refreshing || loading} onclick={() => refreshReminders()}>{t('Muat ulang', 'Refresh')}</Button>
  </div>

  {#if stale}
    <Alert tone="warning" title={t('Data tersimpan di perangkat ini', 'Saved data (offline)')}>
      {t('Pengingat terakhir yang tersimpan di perangkat ini', 'Showing the last reminders saved on this device')}{updatedAt ? ' · ' + formatDateTimeShort(updatedAt) : ''}. {t('Sambungkan ke server untuk memperbarui pengingat.', 'Connect to the internet to refresh.')}
    </Alert>
  {/if}

  {#if loading && reminders.length === 0}
    <ModeState loading={true} label={t('Memuat pengingat…', 'Loading reminders…')} />
  {:else if loadError && reminders.length === 0}
    <ModeState error={loadError} onretry={() => load()} />
  {:else if reminders.length === 0}
    <EmptyState
      icon="bell"
      title={t('Tidak ada pengingat', 'No reminders')}
      body={t('Tagihan, jadwal, rencana DCA, dan persetujuan yang perlu perhatian akan muncul di sini.', 'Bills, schedule, DCA plans, and approvals that need attention will appear here.')}
    />
  {:else}
    <div class="rm-summary">
      <Badge tone="accent"><Icon name="bell" size="sm" /> {t(total + ' pengingat', total + ' reminders')}</Badge>
      {#if overdueCount > 0}<Badge tone="error">{t(overdueCount + ' terlambat', overdueCount + ' overdue')}</Badge>{/if}
      {#if todayCount > 0}<Badge tone="warning">{t(todayCount + ' hari ini', todayCount + ' today')}</Badge>{/if}
    </div>
    {#each groups as group (group.kind)}
      <section class="v3-card" aria-label={kindLabel(group.kind)}>
        <div class="v3-sechead">
          <h2 class="v3-sectitle">{kindLabel(group.kind)}</h2>
          <Badge tone="neutral">{group.items.length}</Badge>
        </div>
        <ul class="v3-list rm-list">
          {#each group.items as it (it.id)}
            <li>
              <span class="rm-item__icon rm-item__icon--{it.kind}" aria-hidden="true"><Icon name={KIND_ICON[it.kind]} size="sm" /></span>
              <div class="v3-li__body">
                <span class="v3-li__title">{itemTitle(it)}</span>
                {#if itemSubtitle(it)}<span class="v3-li__sub">{itemSubtitle(it)}</span>{/if}
                {#if it.detail}<span class="v3-li__note">{it.detail}</span>{/if}
                <div class="rm-item__meta">
                  <Badge tone={dayTone(it)}>{dayLabel(it)}</Badge>
                  <span class="rm-item__date">{itemDateText(it)}</span>
                </div>
              </div>
              <div class="rm-item__side">
                <Button variant="secondary" size="sm" href={base + it.link}>{linkLabel(it)}</Button>
              </div>
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  {/if}

  <section class="v3-card v3-card--pad rm-push" aria-label={t('Notifikasi perangkat', 'Device notifications')}>
    <div class="v3-sechead">
      <h2 class="v3-sectitle">{t('Notifikasi di perangkat ini', 'Notifications on this device')}</h2>
      {#if pushLoaded}
        <Badge tone={pushConfig?.push_enabled ? 'success' : 'neutral'}>
          {pushConfig?.push_enabled ? t('Notifikasi push aktif di server', 'Push on at server') : t('Notifikasi push nonaktif di server', 'Push off at server')}
        </Badge>
      {/if}
    </div>
    <p class="v3-hint">{t('Terima notifikasi peramban untuk tagihan, jadwal, DCA, dan persetujuan meski aplikasi tidak terbuka.', 'Receive bill, schedule, DCA, and approval reminders as browser notifications even when the app is closed.')}</p>

    <div class="rm-status">
      <Badge tone={support.supported ? 'success' : 'neutral'}>
        {support.supported ? t('Peramban mendukung notifikasi push', 'Browser supported') : t('Peramban tidak mendukung notifikasi push', 'Browser not supported')}
      </Badge>
      <Badge tone={permissionTone()}>{permissionLabel()}</Badge>
      <Badge tone={subscribed ? 'success' : 'neutral'}>
        {subscribed ? t('Perangkat ini berlangganan notifikasi', 'This device is subscribed') : t('Perangkat ini belum berlangganan notifikasi', 'This device is not subscribed')}
      </Badge>
    </div>

    {#if pushConfigError}
      <Alert tone="error" title={t('Pengaturan notifikasi tidak dapat dimuat', 'Notification settings could not be loaded')}>{pushConfigError}</Alert>
    {:else if pushConfig && !pushConfig.push_enabled}
      <Alert tone="info" title={t('Notifikasi push belum diatur', 'Push notifications are not configured')}>
        {t('Admin server perlu menetapkan VAPID_PUBLIC_KEY dan VAPID_PRIVATE_KEY. Pengingat di halaman ini tetap berfungsi.', 'The server admin needs to set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY. Reminders on this page still work.')}
      </Alert>
    {:else if !support.supported}
      <Alert tone="info" title={t('Notifikasi perangkat tidak tersedia di sini', 'Device notifications are not available here')}>{unsupportedText()}</Alert>
    {:else if permission === 'denied'}
      <Alert tone="warning" title={t('Izin notifikasi ditolak', 'Notification permission denied')}>
        {t('Izinkan notifikasi untuk situs ini di pengaturan peramban atau perangkat. Lalu muat ulang halaman ini.', 'Allow notifications for this site in browser or device settings, then reload this page.')}
      </Alert>
    {/if}

    {#if pushError}
      <Alert tone="error" title={t('Notifikasi', 'Notifications')}>{pushError}</Alert>
    {/if}
    {#if pushStatus}
      <Alert tone="success" title={t('Notifikasi', 'Notifications')}>{pushStatus}</Alert>
    {/if}

    {#if pushConfig?.push_enabled && support.supported}
      <div class="rm-actions">
        {#if !subscribed}
          <Button variant="primary" icon="bell" loading={pushBusy === 'enable'} disabled={!!pushBusy || !support.canRequest} onclick={enablePush}>
            {t('Aktifkan notifikasi di perangkat ini', 'Enable notifications on this device')}
          </Button>
        {:else}
          <Button variant="secondary" icon="check" loading={pushBusy === 'test'} disabled={!!pushBusy} onclick={testPush}>
            {t('Kirim notifikasi uji', 'Send test notification')}
          </Button>
          <Button variant="ghost" icon="close" loading={pushBusy === 'disable'} disabled={!!pushBusy} onclick={disablePush}>
            {t('Matikan notifikasi di perangkat ini', 'Turn off notifications on this device')}
          </Button>
        {/if}
      </div>
    {/if}

    <p class="rm-note">{t('Di iPhone/iPad (iOS 16.4+), notifikasi hanya berfungsi jika aplikasi terpasang di Layar Utama dan dibuka lewat HTTPS.', 'iPhone/iPad: notifications only work after installing the app to the Home Screen (iOS 16.4+) and opening it over HTTPS.')}</p>
    <p class="rm-note">{t('Admin server mengatur kunci VAPID lewat variabel lingkungan. Notifikasi di perangkat ini berlaku untuk ruang aktif.', 'VAPID keys are configured by the server admin via environment variables. Notifications on this device apply to the currently active space.')}</p>
  </section>
</div>
