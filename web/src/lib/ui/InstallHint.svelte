<script lang="ts">
  import Alert from './Alert.svelte';
  import Button from './Button.svelte';
  import Icon from './Icon.svelte';
  import { pwa } from '$lib/pwa.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  let { dismissible = false, ondismiss }: { dismissible?: boolean; ondismiss?: () => void } = $props();
</script>

{#if pwa.standalone}
  <!-- already installed: nothing to hint -->
{:else if pwa.canShowIosHint}
  <Alert tone="info" title={t('Pasang di layar utama', 'Install to home screen')} onclose={dismissible ? ondismiss : undefined}>
    {t('Ketuk Bagikan', 'Tap Share')} <Icon name="share" size="sm" />{t(', lalu pilih “Tambah ke Layar Utama”. Jika Bendahara memerlukan Tailscale, aktifkan Tailscale sebelum membuka aplikasi.', ', then choose “Add to Home Screen”. If Bendahara requires Tailscale, turn it on before opening the app.')}
  </Alert>
{:else if pwa.installEvent}
  <Alert tone="info" title={t('Pasang aplikasi', 'Install app')} onclose={dismissible ? ondismiss : undefined}>
    {t('Buka Bendahara langsung dari layar utama.', 'Open Bendahara straight from your home screen, like a regular app.')}
    {#snippet action()}<Button size="sm" variant="primary" onclick={() => pwa.install()}>{t('Pasang aplikasi', 'Install app')}</Button>{/snippet}
  </Alert>
{/if}
