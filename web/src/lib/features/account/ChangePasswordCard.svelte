<script lang="ts">
  import { api, ApiError } from '$lib/api/client';
  import Alert from '$lib/ui/Alert.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Input from '$lib/ui/Input.svelte';
  import { toast, ui } from '$lib/stores/ui.svelte';
  import { errorText } from '$lib/features/v3-wealth/shared';
  import { t } from '$lib/i18n/lang.svelte';
  import { passwordFieldMessage, validatePasswordForm, type PasswordErrorMap } from './model';

  let { onchanged }: { onchanged?: () => void | Promise<void> } = $props();

  let current = $state('');
  let next = $state('');
  let confirm = $state('');
  let fieldErrors = $state<PasswordErrorMap>({});
  let serverErrors = $state<{ current?: string; next?: string }>({});
  let formError = $state('');
  let saving = $state(false);
  const offline = $derived(!ui.online);

  const currentError = $derived(serverErrors.current || (fieldErrors.current ? passwordFieldMessage(fieldErrors.current, 'current', t) : ''));
  const nextError = $derived(serverErrors.next || (fieldErrors.next ? passwordFieldMessage(fieldErrors.next, 'next', t) : ''));
  const confirmError = $derived(fieldErrors.confirm ? passwordFieldMessage(fieldErrors.confirm, 'confirm', t) : '');

  function clearField(field: 'current' | 'next' | 'confirm') {
    if (fieldErrors[field]) fieldErrors = { ...fieldErrors, [field]: undefined };
    if (field === 'current' && serverErrors.current) serverErrors = { ...serverErrors, current: undefined };
    if (field === 'next' && serverErrors.next) serverErrors = { ...serverErrors, next: undefined };
    if (formError) formError = '';
  }

  async function submit() {
    if (saving) return;
    formError = '';
    serverErrors = {};
    const errors = validatePasswordForm({ current, next, confirm });
    fieldErrors = errors;
    if (errors.current || errors.next || errors.confirm) return;
    saving = true;
    try {
      await api('/auth/password', { method: 'POST', body: { current_password: current, new_password: next } });
      current = '';
      next = '';
      confirm = '';
      fieldErrors = {};
      serverErrors = {};
      toast(t('Kata sandi sudah diperbarui. Sesi di perangkat lain sudah berakhir.', 'Password updated. Other devices have been signed out.'), { tone: 'success' });
      await onchanged?.();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'invalid_credentials') {
        serverErrors = { current: t('Kata sandi saat ini salah.', 'Current password is incorrect.') };
      } else if (e instanceof ApiError && e.code === 'weak_password') {
        serverErrors = { next: t('Kata sandi baru minimal 8 karakter.', 'New password must be at least 8 characters.') };
      } else if (e instanceof ApiError && e.code === 'same_password') {
        serverErrors = { next: t('Gunakan kata sandi yang berbeda dari kata sandi saat ini.', 'New password must differ from the current one.') };
      } else if (e instanceof ApiError && e.code === 'unauthorized') {
        formError = t('Sesi berakhir. Masuk lagi.', 'Session expired. Please sign in again.');
      } else if (e instanceof ApiError && e.status === 429) {
        formError = t('Terlalu banyak percobaan. Tunggu sebentar. Lalu coba lagi.', 'Too many attempts. Wait a moment and try again.');
      } else {
        formError = errorText(e, t('Gagal mengubah kata sandi.', 'Password could not be changed.'));
      }
    } finally {
      saving = false;
    }
  }
</script>

<section class="v3-card v3-card--pad vw-stack" aria-labelledby="acc-pass-title">
  <div>
    <h2 class="v3-sectitle" id="acc-pass-title">{t('Ubah kata sandi', 'Change password')}</h2>
    <p class="v3-hint">
      {t(
        'Gunakan minimal 8 karakter. Setelah kata sandi disimpan, semua sesi di perangkat lain otomatis berakhir. Sesi di perangkat ini tetap aktif.',
        'Use at least 8 characters. After saving, all other devices are signed out; this device stays signed in.'
      )}
    </p>
  </div>

  {#if offline}<Alert tone="info">{t('Sambungkan ke server untuk mengubah kata sandi.', 'Connection required to change your password.')}</Alert>{/if}
  {#if formError}<Alert tone="error" onclose={() => (formError = '')}>{formError}</Alert>{/if}

  <form class="v3-fields" onsubmit={(e) => { e.preventDefault(); void submit(); }}>
    <Input
      label={t('Kata sandi saat ini', 'Current password')}
      type="password"
      autocomplete="current-password"
      bind:value={current}
      error={currentError}
      required
      oninput={() => clearField('current')}
      placeholder={t('Kata sandi saat masuk', 'Sign-in password')}
    />
    <div class="v3-fields v3-fields--row">
      <Input
        label={t('Kata sandi baru (min. 8 karakter)', 'New password (min. 8 characters)')}
        type="password"
        autocomplete="new-password"
        maxlength={200}
        bind:value={next}
        error={nextError}
        required
        oninput={() => clearField('next')}
      />
      <Input
        label={t('Ulangi kata sandi baru', 'Repeat new password')}
        type="password"
        autocomplete="new-password"
        maxlength={200}
        bind:value={confirm}
        error={confirmError}
        required
        oninput={() => clearField('confirm')}
      />
    </div>
    <div class="v3-actions">
      <Button type="submit" variant="primary" icon="lock" loading={saving} disabled={saving || offline}>
        {t('Simpan kata sandi baru', 'Save new password')}
      </Button>
    </div>
  </form>
</section>
