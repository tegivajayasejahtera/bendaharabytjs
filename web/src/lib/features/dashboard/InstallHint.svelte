<script lang="ts">
  import { onMount } from 'svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  import { readDismissed, dismissKey, INSTALL_HINT_KEY } from '$lib/ui/dismiss';

  // Dismissing the install hint is per day like every other info banner (it returns tomorrow while
  // the app is not installed); actually installing it silences it for good.
  const INSTALLED_KEY = 'bd.installHint';
  const SESS = 'bd.sessions';
  let available = $state(false);
  let installed = $state(false);
  let ios = $state(false);
  let prompt = $state<{ prompt: () => Promise<void> } | null>(null);
  let day = $state(session.today);
  let keys = $state<string[]>([]);

  $effect(() => {
    const d = session.today;
    if (d !== day) day = d;
    keys = readDismissed(d); // also runs on mount: localStorage is client-only
  });
  const hidden = $derived(installed || keys.includes(INSTALL_HINT_KEY));
  const show = $derived(available && !hidden);
  const dismiss = () => (keys = dismissKey(session.today, INSTALL_HINT_KEY));

  onMount(() => {
    try {
      if (localStorage.getItem(INSTALLED_KEY) === 'installed') {
        installed = true;
        return;
      }
    } catch {
      /* storage unavailable */
    }
    const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
    if (standalone) return;
    ios = /iPhone|iPad/.test(navigator.userAgent);
    let n = Number(localStorage.getItem(SESS) ?? '0');
    if (!sessionStorage.getItem(SESS)) {
      n += 1;
      localStorage.setItem(SESS, String(n));
      sessionStorage.setItem(SESS, '1');
    }
    const onPrompt = (e: Event) => {
      e.preventDefault();
      prompt = e as unknown as { prompt: () => Promise<void> };
      available = n >= 3;
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    available = ios && n >= 3;
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  });
  async function install() {
    await prompt?.prompt();
    try {
      localStorage.setItem(INSTALLED_KEY, 'installed');
    } catch {
      /* storage unavailable: still hide for this view */
    }
    installed = true;
    available = false;
  }
</script>

{#if show}
  <Alert tone="info" title={t('Pasang di layar utama', 'Install to home screen')} onclose={dismiss}>
    {#if ios}
      {t('Ketuk Bagikan', 'Tap the Share icon')} <Icon name="share" size="sm" />, {t('lalu pilih “Tambah ke Layar Utama”. Jika Bendahara memerlukan Tailscale, aktifkan Tailscale sebelum membuka aplikasi.', 'then Add to Home Screen. If Bendahara requires Tailscale, turn it on before opening the app.')}
    {:else}
      {t('Buka Bendahara dari layar utama tanpa membuka peramban.', 'Open Bendahara straight from your home screen, without opening a browser.')}
    {/if}
    {#snippet action()}{#if prompt}<Button size="sm" onclick={install}>{t('Pasang aplikasi', 'Install app')}</Button>{/if}{/snippet}
  </Alert>
{/if}
