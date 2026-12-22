<script lang="ts">
  import { base } from '$app/paths';
  import { api, ApiError } from '$lib/api/client';
  import Alert from '$lib/ui/Alert.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Input from '$lib/ui/Input.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { errorText } from '$lib/features/v3-wealth/shared';
  import { t } from '$lib/i18n/lang.svelte';
  import { ACCOUNT_DELETE_CONFIRM, canDeleteAccount } from './model';
  import { clearLocalAccountData } from './local';

  let password = $state('');
  let confirm = $state('');
  let fieldErrors = $state<{ password?: string; confirm?: string }>({});
  let formError = $state('');
  let busy = $state(false);
  let deleting = $state(false);
  const offline = $derived(!ui.online);
  const valid = $derived(canDeleteAccount(password, confirm));

  function clearField(field: 'password' | 'confirm') {
    if (fieldErrors[field]) fieldErrors = { ...fieldErrors, [field]: undefined };
    if (formError) formError = '';
  }

  async function submit() {
    if (busy || deleting || !valid) return;
    formError = '';
    fieldErrors = {};
    busy = true;
    try {
      await api('/auth/account', { method: 'DELETE', body: { password, confirm } });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'invalid_credentials') {
        fieldErrors = { password: t('Kata sandi salah.', 'Incorrect password.') };
      } else if (e instanceof ApiError && e.code === 'bad_request' && (e.details as { field?: string } | undefined)?.field === 'confirm') {
        fieldErrors = { confirm: t('Ketik DELETE dengan huruf kapital untuk mengonfirmasi.', 'Type DELETE (uppercase) to confirm.') };
      } else if (e instanceof ApiError && e.code === 'unauthorized') {
        formError = t('Sesi berakhir. Masuk lagi.', 'Session expired. Please sign in again.');
      } else if (e instanceof ApiError && e.status === 429) {
        formError = t('Terlalu banyak percobaan. Tunggu sebentar. Lalu coba lagi.', 'Too many attempts. Wait a moment and try again.');
      } else {
        formError = errorText(e, t('Akun gagal dihapus. Coba lagi.', 'The account could not be deleted. Try again.'));
      }
      busy = false;
      return;
    }
    // The account is gone on the server; now clear only this account's local data and leave.
    deleting = true;
    const me = session.me;
    const username = me?.user.username ?? '';
    const spaceIds = Array.from(
      new Set(
        [...(me?.spaces ?? []).map((s) => s.id), ...(me?.ledgers ?? []).map((l) => l.id), me?.ledger.id].filter(
          (v): v is string => typeof v === 'string' && v.length > 0
        )
      )
    );
    password = '';
    confirm = '';
    // Tell the layout's offline layer to purge caches for this account; our own scrub is a fallback.
    try {
      window.dispatchEvent(new CustomEvent('bd:local-wipe', { detail: { username, spaceIds } }));
    } catch {
      /* CustomEvent unavailable */
    }
    try {
      await clearLocalAccountData(username, spaceIds);
    } catch {
      /* local cleanup is best-effort; the account is already deleted on the server */
    }
    location.assign(base + '/login');
  }
</script>

<section class="v3-card v3-card--pad vw-stack acc-danger" aria-labelledby="acc-delete-title">
  <div>
    <h2 class="v3-sectitle" id="acc-delete-title">{t('Hapus akun', 'Delete account')}</h2>
    <p class="v3-hint">
      {t(
        'Server langsung menghapus akun secara permanen. Baca dampaknya sebelum melanjutkan.',
        'Account deletion is permanent and applies on the server immediately. Read the effects carefully before continuing.'
      )}
    </p>
  </div>

  <Alert tone="warning" title={t('Tindakan ini tidak bisa dibatalkan.', 'This action cannot be undone.')}>
    {t('Data yang dihapus tidak bisa dipulihkan. Jika perlu, ekspor data penting sebelum menghapus akun.', 'Deleted data cannot be restored. Export important data first if needed.')}
  </Alert>

  <ul class="acc-danger__list">
    <li>{t('Bendahara menghapus data pribadi dan ruang Pribadi milikmu secara permanen.', 'Your personal data and Personal space are permanently deleted.')}</li>
    <li>
      {t(
        'Bendahara mengalihkan ruang Pasangan atau Bisnis milikmu ke anggota lain yang paling awal bergabung. Jika tidak ada anggota lain, Bendahara menghapus ruang itu.',
        'Shared spaces (Couple/Business) you own are transferred to the earliest other member. If no other member remains, the space is deleted too.'
      )}
    </li>
    <li>
      {t(
        'Di ruang bersama milik anggota lain, Bendahara menyimpan riwayatmu dengan nama tampilanmu. Riwayat itu tidak lagi terhubung ke akunmu.',
        'In shared spaces owned by other members, your history stays under your display name without an account.'
      )}
    </li>
    <li>{t('Bendahara mengakhiri semua sesi akun ini. Kamu tidak bisa masuk lagi dengan akun ini.', 'All your sessions are revoked and you can no longer sign in with this account.')}</li>
  </ul>

  <p class="v3-note">
    <a class="bd-link" href={base + '/ekspor'}>{t('Buka Ekspor untuk menyimpan data', 'Open Export to save your data')}</a>
  </p>

  {#if offline}<Alert tone="info">{t('Sambungkan ke server untuk menghapus akun.', 'Connection required to delete your account.')}</Alert>{/if}
  {#if formError}<Alert tone="error" onclose={() => (formError = '')}>{formError}</Alert>{/if}

  <form class="v3-fields" onsubmit={(e) => { e.preventDefault(); void submit(); }}>
    <Input
      label={t('Kata sandi akun', 'Account password')}
      type="password"
      autocomplete="current-password"
      bind:value={password}
      error={fieldErrors.password}
      required
      oninput={() => clearField('password')}
      placeholder={t('Kata sandi saat masuk', 'Sign-in password')}
    />
    <Input
      label={t('Ketik DELETE untuk konfirmasi', 'Type DELETE to confirm')}
      autocomplete="off"
      maxlength={20}
      bind:value={confirm}
      error={fieldErrors.confirm}
      help={t('Gunakan huruf kapital. Tombol hapus aktif setelah kamu memasukkan kata sandi dan mengetik DELETE.', 'All uppercase. The delete button enables once the password is filled in and DELETE is typed.')}
      placeholder={ACCOUNT_DELETE_CONFIRM}
      oninput={() => clearField('confirm')}
    />
    <div class="v3-actions">
      <Button type="submit" variant="danger" icon="trash" loading={busy} disabled={!valid || busy || offline}>
        {deleting ? t('Menghapus akun…', 'Deleting account…') : t('Hapus akun secara permanen', 'Permanently delete account')}
      </Button>
    </div>
  </form>
</section>

<style>
  .acc-danger {
    border-color: var(--color-error);
  }
  .acc-danger__list {
    margin: 0;
    padding-left: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--text-sm-size);
    line-height: 1.5;
    color: var(--color-text);
  }
</style>
