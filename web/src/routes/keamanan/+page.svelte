<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import '$lib/features/v3-wealth/wealth.css';
  import { pageTitle } from '$lib/i18n/strings';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import ChangePasswordCard from '$lib/features/account/ChangePasswordCard.svelte';
  import SessionsCard from '$lib/features/account/SessionsCard.svelte';
  import DeleteAccountCard from '$lib/features/account/DeleteAccountCard.svelte';
  import { t } from '$lib/i18n/lang.svelte';

  let sessionsRefresh = $state(0);
</script>

<svelte:head><title>{pageTitle(t('Keamanan akun', 'Account security'))}</title></svelte:head>

<BackHeader title={t('Keamanan akun', 'Account security')} back="/preferensi" />

<div class="bd-page vw-page">
  <p class="v3-hint">
    {t('Kelola kata sandi, perangkat yang sedang masuk, dan penghapusan akunmu.', 'Manage your password, signed-in devices, and account deletion.')}
  </p>
  <ChangePasswordCard
    onchanged={() => {
      sessionsRefresh += 1;
    }}
  />
  <SessionsCard refreshKey={sessionsRefresh} />
  <DeleteAccountCard />
</div>
