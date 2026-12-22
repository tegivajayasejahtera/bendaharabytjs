<script lang="ts">
  import { api, ApiError } from '$lib/api/client';
  import { t } from '$lib/i18n/lang.svelte';
  import Icon from './Icon.svelte';

  let {
    mode = 'app',
    spaceId = '',
    spaceName = ''
  }: { mode?: 'app' | 'org'; spaceId?: string; spaceName?: string } = $props();

  let pin = $state('');
  let error = $state('');
  let busy = $state(false);
  let input = $state<HTMLInputElement | null>(null);

  const title = $derived(mode === 'org' ? t('Ruang bisnis terkunci', 'Business space locked') : t('Bendahara terkunci', 'Bendahara is locked'));
  const body = $derived(
    mode === 'org'
      ? spaceName
        ? t(
            `Masukkan PIN organisasi untuk membuka data di ${spaceName}.`,
            `Enter the organization PIN for ${spaceName} to unlock the data.`
          )
        : t('Masukkan PIN organisasi untuk membuka data.', 'Enter the organization PIN to unlock the data.')
      : t('Masukkan PIN aplikasi untuk melanjutkan.', 'Enter your app PIN to continue.')
  );

  function oninput(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    pin = el.value.replace(/\D/g, '').slice(0, 6);
    el.value = pin;
    if (error) error = '';
  }

  async function submit(e: Event) {
    e.preventDefault();
    if (busy) return;
    if (pin.length < 4) {
      error = t('PIN harus berisi minimal 4 digit.', 'PIN must be at least 4 digits.');
      input?.focus();
      return;
    }
    busy = true;
    error = '';
    try {
      if (mode === 'org') {
        await api('/spaces/' + encodeURIComponent(spaceId) + '/unlock', { method: 'POST', body: { pin } });
      } else {
        await api('/auth/pin/verify', { method: 'POST', body: { pin } });
      }
      location.reload();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) error = t('Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.', 'Too many attempts. Wait a moment and try again.');
        else if (err.status === 401 || err.status === 403) error = t('PIN salah. Coba lagi.', 'Incorrect PIN. Try again.');
        else error = err.message || t('PIN tidak dapat diverifikasi.', 'PIN could not be verified.');
      } else {
        error = t('Tidak dapat terhubung ke server. Coba lagi.', 'Cannot connect to the server. Try again.');
      }
      pin = '';
      busy = false;
      input?.focus();
    }
  }
</script>

<div class="lock" role="dialog" aria-modal="true" aria-labelledby="lock-title">
  <div class="lock__card">
    <div class="lock__glyph" aria-hidden="true"><Icon name="lock" size="lg" /></div>
    <h2 id="lock-title" class="lock__title">{title}</h2>
    <p class="lock__body">{body}</p>
    <form class="lock__form" onsubmit={submit} novalidate>
      <label class="bd-label" for="lock-pin">PIN</label>
      <input
        id="lock-pin"
        bind:this={input}
        class="bd-input lock__pin bd-num"
        type="password"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="6"
        placeholder="••••"
        value={pin}
        oninput={oninput}
        disabled={busy}
      />
      {#if error}<p class="lock__error" role="alert">{error}</p>{/if}
      <button type="submit" class="bd-btn bd-btn--primary bd-btn--lg bd-btn--block" disabled={busy || pin.length < 4}>
        {#if busy}<span class="bd-spinner" aria-hidden="true"></span>{/if}
        {busy ? t('Membuka kunci…', 'Unlocking…') : t('Buka kunci', 'Unlock')}
      </button>
    </form>
    <p class="lock__hint">{t('Data tetap tersimpan di perangkat ini. Masukkan PIN untuk membukanya.', 'Data on this device stays stored and cannot be opened without the PIN.')}</p>
  </div>
</div>

<style>
  .lock {
    position: fixed;
    inset: 0;
    z-index: 200;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-4);
    background: radial-gradient(110% 70% at 50% 0%, rgba(47, 111, 235, 0.35), transparent 65%),
      linear-gradient(160deg, #111111 0%, #0f1626 60%, #111111 100%);
  }
  .lock__card {
    width: min(400px, 100%);
    padding: var(--space-6) var(--space-5) var(--space-5);
    background: var(--color-surface);
    color: var(--color-text);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lg);
    text-align: center;
  }
  .lock__glyph {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 56px;
    height: 56px;
    margin-bottom: var(--space-3);
    border-radius: var(--radius-lg);
    background: var(--color-accent-subtle);
    color: var(--color-accent-text);
  }
  .lock__title {
    font-family: var(--font-display);
    font-size: var(--text-h4-size);
    font-weight: 600;
    margin: 0;
  }
  .lock__body {
    margin: var(--space-1) 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
  }
  .lock__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-top: var(--space-5);
    text-align: left;
  }
  .lock__pin {
    min-height: var(--bd-touch);
    font-size: var(--text-h5-size);
    letter-spacing: 0.35em;
    text-align: center;
  }
  .lock__error {
    margin: 0;
    color: var(--color-error-text);
    font-size: var(--text-sm-size);
  }
  .lock__hint {
    margin: var(--space-4) 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-caption-size);
  }
</style>
