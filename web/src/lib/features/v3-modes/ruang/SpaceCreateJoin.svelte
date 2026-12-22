<script lang="ts">
  import { toast } from '$lib/stores/ui.svelte';
  import { switchSpace } from '$lib/ui/spaceSwitch';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Input from '$lib/ui/Input.svelte';
  import { createSpace, joinSpace } from '$lib/features/v3-modes/api';
  import { errorText } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  let mode = $state<'couple' | 'business'>('couple');
  let name = $state('');
  let createError = $state('');
  let creating = $state(false);

  let code = $state('');
  let joinError = $state('');
  let joining = $state(false);

  async function create() {
    if (creating) return;
    const clean = name.trim();
    if (!clean) {
      createError = t('Nama ruang wajib diisi.', 'Space name is required.');
      return;
    }
    if (clean.length > 60) {
      createError = t('Nama ruang maksimal 60 karakter.', 'Space name is at most 60 characters.');
      return;
    }
    creating = true;
    createError = '';
    try {
      const res = await createSpace(mode, clean);
      toast(t('Ruang baru sudah dibuat. Membuka ruang…', 'Space created. Opening the new space…'), { tone: 'success' });
      switchSpace(res.space.id);
    } catch (e) {
      createError = errorText(e, t('Gagal membuat ruang baru.', 'The new space could not be created.'));
      creating = false;
    }
  }

  function onCodeInput(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const digits = el.value.replace(/\D/g, '').slice(0, 6);
    code = digits;
    el.value = digits;
    if (joinError) joinError = '';
  }

  async function join() {
    if (joining) return;
    const clean = code.replace(/\D/g, '');
    if (clean.length !== 6) {
      joinError = t('Masukkan kode undangan 6 digit.', 'The invite code must be 6 digits.');
      return;
    }
    joining = true;
    joinError = '';
    try {
      const res = await joinSpace(clean);
      toast(res.already_member ? t('Kamu sudah menjadi anggota ruang ini.', 'You are already a member of this space.') : t('Berhasil bergabung ke ruang.', 'Joined successfully.'), { tone: 'success' });
      switchSpace(res.space.id);
    } catch (e) {
      joinError = errorText(e, t('Gagal bergabung ke ruang dengan kode undangan ini.', 'Could not join with that code.'));
      joining = false;
    }
  }
</script>

<div class="v3-grid--2">
  <section class="v3-card" aria-label={t('Buat ruang baru', 'Create a new space')}>
    <h2 class="v3-sectitle">{t('Buat ruang baru', 'Create a new space')}</h2>
    <p class="v3-hint">{t('Pisahkan keuangan pribadi, rumah tangga, dan usaha dalam satu akun.', 'Keep personal, household, and business finances separate in one account.')}</p>

    <div class="v3-grid--2" role="group" aria-label={t('Mode ruang baru', 'New space mode')}>
      <button type="button" class="v3-opt v3-dirbtn" aria-pressed={mode === 'couple'} onclick={() => { mode = 'couple'; createError = ''; }}>
        <span class="v3-opt__label"><Icon name="heart-pulse" size="sm" /> {t('Pasangan', 'Couple')}</span>
        <span class="v3-note">{t('Ruang untuk 2 orang dengan fitur jadwal, jurnal, info penting, simulasi, keluarga, dan konfirmasi transaksi besar.', 'A space for two: schedules, journal, important info, simulations, family, and large transaction confirmation.')}</span>
      </button>
      <button type="button" class="v3-opt v3-dirbtn" aria-pressed={mode === 'business'} onclick={() => { mode = 'business'; createError = ''; }}>
        <span class="v3-opt__label"><Icon name="briefcase" size="sm" /> {t('Bisnis', 'Business')}</span>
        <span class="v3-note">{t('Ruang usaha dengan peran Owner, Manager, dan Admin. Fiturnya mencakup persetujuan transaksi, Prive, tim, serta laba rugi.', 'A business with Owner, Manager, and Admin: transaction approvals, Prive, team, and profit & loss.')}</span>
      </button>
    </div>

    {#if createError}
      <div class="bd-alert bd-alert--error" role="alert">
        <Icon name="error" class="bd-alert__icon" />
        <div class="bd-alert__body"><span>{createError}</span></div>
      </div>
    {/if}

    <form class="v3-fields" onsubmit={(e) => { e.preventDefault(); void create(); }}>
      <Input
        label={mode === 'couple' ? t('Nama ruang pasangan', 'Couple space name') : t('Nama usaha', 'Business name')}
        bind:value={name}
        maxlength={60}
        required
        placeholder={mode === 'couple' ? t('Contoh: Rumah Kami', 'Example: Our Home') : t('Contoh: Usaha Kami', 'Example: Our Business')}
      />
      <div class="v3-actions">
        <Button variant="primary" icon="plus" loading={creating} disabled={creating} onclick={create}>
          {mode === 'couple' ? t('Buat ruang pasangan', 'Create couple space') : t('Buat ruang bisnis', 'Create business space')}
        </Button>
      </div>
    </form>
  </section>

  <section class="v3-card" aria-label={t('Gabung dengan kode undangan', 'Join with an invite code')}>
    <h2 class="v3-sectitle">{t('Gabung dengan kode', 'Join with a code')}</h2>
    <p class="v3-hint">{t('Masukkan kode undangan 6 digit dari pasangan atau Owner untuk bergabung ke ruang mereka.', 'Have a 6-digit invite code from your partner or an Owner? Enter it here to join their space.')}</p>

    {#if joinError}
      <div class="bd-alert bd-alert--error" role="alert">
        <Icon name="error" class="bd-alert__icon" />
        <div class="bd-alert__body"><span>{joinError}</span></div>
      </div>
    {/if}

    <form class="v3-fields" onsubmit={(e) => { e.preventDefault(); void join(); }}>
      <div class="v3-fields">
        <label class="bd-label" for="ruang-join-code">{t('Kode undangan', 'Invite code')}</label>
        <input
          id="ruang-join-code"
          class="bd-input bd-num v3-mono"
          type="text"
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength="6"
          placeholder={t('6 digit, contoh 482913', '6 digits, e.g. 482913')}
          value={code}
          oninput={onCodeInput}
          style="letter-spacing:.28em;font-size:var(--text-h5-size)"
        />
        <span class="v3-note">{t('Kode berlaku selama 24 jam dan hanya bisa dipakai 1 kali.', 'Invite codes are valid for 24 hours and can only be used once.')}</span>
      </div>
      <div class="v3-actions">
        <Button variant="secondary" icon="user" loading={joining} disabled={joining || code.length !== 6} onclick={join}>{t('Gabung ke ruang', 'Join space')}</Button>
      </div>
    </form>
  </section>
</div>
