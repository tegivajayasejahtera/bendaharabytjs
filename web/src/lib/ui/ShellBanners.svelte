<script lang="ts">
  import Alert from './Alert.svelte';
  import Button from './Button.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { syncStatus } from '$lib/sync/status.svelte';
  import { base } from '$app/paths';
  import { t } from '$lib/i18n/lang.svelte';
  import { readDismissed, dismissKey, OFFLINE_BANNER_KEY } from './dismiss';

  // Info banner dismissals are per day (same bd.dismissed entry as the Beranda alerts): the banner
  // returns tomorrow while the condition still holds. The auth banner stays undismissable — it is
  // the only way back in.
  let day = $state(session.today);
  let keys = $state<string[]>([]);
  $effect(() => {
    const d = session.today;
    if (d !== day) day = d;
    keys = readDismissed(d); // also runs on mount: localStorage is client-only
  });
  const hidden = $derived(keys.includes(OFFLINE_BANNER_KEY));
  const hide = () => (keys = dismissKey(session.today, OFFLINE_BANNER_KEY));
</script>

{#if syncStatus.state === 'auth'}
  <Alert tone="info" class="bd-banner">
    {t('Sesi berakhir. Masuk lagi untuk melanjutkan.', 'Session expired. Sign in again to continue.')}
    {#snippet action()}<Button size="sm" href={base + '/login'}>{t('Masuk lagi', 'Sign in again')}</Button>{/snippet}
  </Alert>
{:else if !ui.online && !hidden}
  <Alert tone="info" class="bd-banner" onclose={hide}>
    {t('Tidak ada koneksi. Bendahara menyimpan catatan di perangkat ini dan mengirimnya saat koneksi kembali.', 'No connection. Records are saved on this device and sent when you are back online.')}
  </Alert>
{/if}
