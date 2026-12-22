<script lang="ts">
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { pageTitle } from '$lib/i18n/strings';
  import { api } from '$lib/api/client';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Switch from '$lib/ui/Switch.svelte';
  import Choice from '$lib/ui/Choice.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import { prefs, type ThemePref } from '$lib/stores/prefs.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { repo } from '$lib/db/repo';
  import { errorText, canEditLedgerSettings } from '$lib/features/v3-wealth/shared';
  import { langState, currentLang, t } from '$lib/i18n/lang.svelte';

  // ------------------------------------------------------------- tampilan

  let theme = $state<ThemePref>('system');
  onMount(() => {
    theme = prefs.theme;
  });

  function onThemeChange(e: Event) {
    const v = (e.currentTarget as HTMLInputElement).value;
    theme = v === 'light' || v === 'dark' ? v : 'system';
    prefs.setTheme(theme);
  }

  // ------------------------------------------------------------- keuangan

  const canEdit = $derived(canEditLedgerSettings());
  const EMERGENCY_OPTIONS = [3, 6, 9, 12];
  const dayOptions = $derived(Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: t('Tanggal ' + (i + 1), 'Day ' + (i + 1)) })));

  let cycleDayValue = $state('1');
  let groupsEnabled = $state(true);
  let showRemaining = $state(false);
  let warnBeforeOver = $state(true);
  let savingKey = $state('');
  let saveStatus = $state('');
  let saveError = $state('');

  const budgetMethod = $derived(ledger.setting<string>('budget_method') === 'balanced' ? 'balanced' : 'custom');
  const emergencyMonths = $derived.by(() => {
    const v = Number(ledger.setting<number>('emergency_months') || 3);
    return EMERGENCY_OPTIONS.includes(v) ? v : 3;
  });

  function readSettings() {
    cycleDayValue = String(Number(ledger.setting<number>('cycle_start_day') || 1));
    groupsEnabled = ledger.setting<boolean>('budget_groups_enabled') !== false;
    showRemaining = !!ledger.setting<boolean>('show_remaining');
    warnBeforeOver = ledger.setting<boolean>('warn_before_over') !== false;
  }

  $effect(() => {
    void ledger.rev;
    readSettings();
  });

  async function saveSetting(key: string, value: unknown) {
    if (savingKey || !canEdit) return;
    savingKey = key;
    saveError = '';
    saveStatus = t('Menyimpan…', 'Saving…');
    try {
      await repo.save('settings', { id: 'L:' + key, member_id: null, key, value });
      saveStatus = t('Tersimpan di perangkat ini dan disinkronkan ke server.', 'Saved on this device and synced to the server.');
      toast(t('Preferensi disimpan.', 'Preferences saved.'), { tone: 'success' });
    } catch (e) {
      saveError = errorText(e, t('Preferensi gagal disimpan.', 'Preferences could not be saved.'));
      saveStatus = '';
      toast(saveError, { tone: 'error' });
      readSettings();
    } finally {
      savingKey = '';
    }
  }

  // ------------------------------------------------------------- keamanan

  let pinSaving = $state(false);
  let pinErrors = $state<Record<string, string>>({});
  let pinFormError = $state('');
  let newPin = $state('');
  let confirmPin = $state('');
  let pinPassword = $state('');
  let pinTimeoutValue = $state('5');
  let removePassword = $state('');
  let removeError = $state('');
  let removeConfirmOpen = $state(false);
  let removing = $state(false);

  const pinEnabled = $derived(!!session.me?.pin?.enabled);
  const pinTimeout = $derived(Number(session.me?.pin?.timeout_minutes || 5));
  const timeoutOptions = $derived.by(() => {
    const list = [5, 15, 30, 60, 120];
    if (!list.includes(pinTimeout)) list.push(pinTimeout);
    return list.sort((a, b) => a - b).map((m) => ({ value: String(m), label: t(m + ' menit', m + ' minutes') }));
  });

  let langSaving = $state(false);

  async function setLanguage(l: 'id' | 'en') {
    if (langSaving || !canEdit) return;
    langSaving = true;
    try {
      langState.setLang(l);
      await repo.save('settings', { id: 'L:language', member_id: null, key: 'language', value: l });
      toast(l === 'en' ? t('Bahasa antarmuka diubah ke English.', 'Interface language changed to English.') : t('Bahasa antarmuka diubah ke Bahasa Indonesia.', 'Interface language changed to Indonesian.'), { tone: 'success' });
    } catch (e) {
      toast(errorText(e, t('Bahasa antarmuka gagal disimpan.', 'Interface language could not be saved.')), { tone: 'error' });
    } finally {
      langSaving = false;
    }
  }

  $effect(() => {
    const timeoutStr = String(pinTimeout);
    if (!pinSaving && !newPin && !confirmPin) pinTimeoutValue = timeoutStr;
  });

  async function savePin() {
    if (pinSaving) return;
    const errs: Record<string, string> = {};
    if (!/^\d{4,6}$/.test(newPin)) errs.newPin = t('Gunakan PIN 4–6 digit.', 'PIN must be 4–6 digits.');
    if (confirmPin !== newPin) errs.confirmPin = t('Masukkan PIN baru yang sama.', 'Repeated new PIN must match.');
    if (!pinPassword) errs.password = t('Masukkan kata sandi akun.', 'Account password is required.');
    pinErrors = errs;
    if (Object.keys(errs).length) return;
    const wasEnabled = pinEnabled;
    const timeout = Number(pinTimeoutValue) || 5;
    pinSaving = true;
    pinFormError = '';
    try {
      const res = await api<{ ok: boolean; enabled: boolean; timeout_minutes?: number }>('/auth/pin', {
        method: 'POST',
        body: { pin: newPin, password: pinPassword, timeout_minutes: timeout }
      });
      const meRef = session.me;
      if (meRef?.pin) {
        meRef.pin.enabled = true;
        meRef.pin.timeout_minutes = res.timeout_minutes ?? timeout;
      }
      newPin = '';
      confirmPin = '';
      pinPassword = '';
      pinErrors = {};
      toast(wasEnabled ? t('PIN aplikasi diperbarui.', 'App PIN updated.') : t('PIN aplikasi diaktifkan.', 'App PIN enabled.'), { tone: 'success' });
    } catch (e) {
      pinFormError = errorText(e, t('PIN gagal disimpan.', 'PIN could not be saved.'));
    } finally {
      pinSaving = false;
    }
  }

  function askRemovePin() {
    removeError = '';
    if (!removePassword) {
      removeError = t('Masukkan kata sandi akun untuk menghapus PIN.', 'Enter your account password to remove the PIN.');
      return;
    }
    removeConfirmOpen = true;
  }

  async function doRemovePin() {
    if (removing) return;
    removing = true;
    removeError = '';
    try {
      await api('/auth/pin', { method: 'DELETE', body: { password: removePassword } });
      const meRef = session.me;
      if (meRef?.pin) meRef.pin.enabled = false;
      removePassword = '';
      toast(t('PIN aplikasi dihapus.', 'App PIN removed.'), { tone: 'success' });
    } catch (e) {
      removeError = errorText(e, t('PIN gagal dihapus.', 'PIN could not be removed.'));
      toast(removeError, { tone: 'error' });
    } finally {
      removing = false;
    }
  }

  const isBusiness = $derived(session.mode === 'business');
</script>

<svelte:head><title>{pageTitle(t('Preferensi', 'Preferences'))}</title></svelte:head>

<div class="bd-page vw-page">
  <section class="vw-section" aria-labelledby="vw-pref-tampilan">
    <h2 class="bd-section-title" id="vw-pref-tampilan">{t('Tampilan', 'Appearance')}</h2>
    <div class="v3-card v3-card--pad vw-stack">
      <div class="vw-settingrow" style="border-top:0;padding-top:0">
        <div class="vw-settingrow__body">
          <span class="vw-settingrow__title">{t('Tema', 'Theme')}</span>
          <span class="v3-hint">{t('Pilih tema Terang atau Gelap, atau gunakan pengaturan perangkat ini.', 'Choose a light or dark theme, or follow this device\'s setting.')}</span>
        </div>
        <div class="vw-settingrow__control">
          <div class="vw-choicecard" role="radiogroup" aria-label={t('Tema tampilan', 'Display theme')}>
            <Choice type="radio" name="vw-theme" value="system" bind:group={theme} label={t('Ikuti sistem', 'Follow system')} help={t('Mengikuti tema perangkat.', 'Matches the device.')} onchange={onThemeChange} />
            <Choice type="radio" name="vw-theme" value="light" bind:group={theme} label={t('Terang', 'Light')} onchange={onThemeChange} />
            <Choice type="radio" name="vw-theme" value="dark" bind:group={theme} label={t('Gelap', 'Dark')} onchange={onThemeChange} />
          </div>
        </div>
      </div>
      <div class="vw-settingrow">
        <div class="vw-settingrow__body">
          <span class="vw-settingrow__title">{t('Bahasa antarmuka', 'Interface language')}</span>
          <span class="v3-hint">{t('Pilih bahasa tampilan aplikasi. Aplikasi menyimpan pilihan ini di ruang dan menyinkronkannya ke semua perangkatmu.', 'Choose the app display language. This choice is saved to the ledger and synced to all your devices.')}</span>
        </div>
        <div class="vw-settingrow__control">
          <div class="vw-seg" role="group" aria-label={t('Bahasa antarmuka', 'Interface language')}>
            <button type="button" class="vw-seg__btn" aria-pressed={currentLang() === 'id'} disabled={!canEdit || langSaving} onclick={() => void setLanguage('id')} lang="id">Bahasa Indonesia</button>
            <button type="button" class="vw-seg__btn" aria-pressed={currentLang() === 'en'} disabled={!canEdit || langSaving} onclick={() => void setLanguage('en')}>English</button>
          </div>
        </div>
      </div>
      {#if !canEdit}
        <p class="v3-note">{t('Hanya Owner ruang yang dapat mengubah bahasa antarmuka.', 'Only the space Owner can change the interface language.')}</p>
      {/if}
    </div>
  </section>

  <section class="vw-section" aria-labelledby="vw-pref-keuangan">
    <h2 class="bd-section-title" id="vw-pref-keuangan">{t('Keuangan', 'Finance')}</h2>
    <div class="v3-card v3-card--pad vw-stack">
      {#if !canEdit}
        <Alert tone="warning" title={t('Hanya bisa dilihat', 'View only')}>{t('Preferensi keuangan hanya dapat diubah oleh Owner ruang ini.', 'Financial preferences can only be changed by the Owner of this space.')}</Alert>
      {/if}
      {#if saveError}
        <Alert tone="error" onclose={() => (saveError = '')}>{saveError}</Alert>
      {/if}

      <div class="vw-settingrow" style="border-top:0;padding-top:0">
        <div class="vw-settingrow__body">
          <span class="vw-settingrow__title">{t('Siklus anggaran', 'Budget cycle')}</span>
          <span class="v3-hint">{t('Periode anggaran dan gaji dimulai pada tanggal ini tiap bulan (1–28). Jika gajian tanggal 25, pengeluaran dihitung dari tanggal 25 sampai tanggal 24 bulan berikutnya.', 'The budget and pay period starts on this day each month (1–28). Example: if payday is the 25th, expenses are counted for the period from the 25th to the 24th of the next month.')}</span>
        </div>
        <div class="vw-settingrow__control">
          <Select
            label={t('Tanggal mulai siklus', 'Cycle start day')}
            value={cycleDayValue}
            options={dayOptions}
            disabled={!canEdit || !!savingKey}
            onchange={(e) => {
              cycleDayValue = (e.currentTarget as HTMLSelectElement).value;
              void saveSetting('cycle_start_day', Number(cycleDayValue));
            }}
          />
        </div>
      </div>

      <div class="vw-settingrow">
        <div class="vw-settingrow__body">
          <span class="vw-settingrow__title">{t('Metode anggaran', 'Budget method')}</span>
          <span class="v3-hint">{t('Pilih Kustom untuk menetapkan batas sendiri per kategori. Pilih Seimbang 50/30/20 untuk memakai panduan kebutuhan, keinginan, dan tabungan.', 'Custom gives you free limits per category. Balanced uses the 50/30/20 guide for needs, wants, and savings.')}</span>
        </div>
        <div class="vw-settingrow__control">
          <div class="vw-seg" role="group" aria-label={t('Metode anggaran', 'Budget method')}>
            <button type="button" class="vw-seg__btn" aria-pressed={budgetMethod === 'custom'} disabled={!canEdit || !!savingKey} onclick={() => saveSetting('budget_method', 'custom')}>{t('Kustom', 'Custom')}</button>
            <button type="button" class="vw-seg__btn" aria-pressed={budgetMethod === 'balanced'} disabled={!canEdit || !!savingKey} onclick={() => saveSetting('budget_method', 'balanced')}>{t('Seimbang 50/30/20', 'Balanced 50/30/20')}</button>
          </div>
        </div>
      </div>
      {#if budgetMethod === 'balanced'}
        <div class="v3-card v3-card--soft" style="gap:var(--space-2)">
          <span class="v3-li__title">{t('Panduan 50/30/20', '50/30/20 guide')}</span>
          <ul class="vw-hintlist">
            <li><strong>50%</strong> {t('kebutuhan pokok: makan, sewa, tagihan, transportasi.', 'essential needs: food, rent, bills, transport.')}</li>
            <li><strong>30%</strong> {t('keinginan: hiburan, hobi, makan di luar.', 'wants: entertainment, hobbies, eating out.')}</li>
            <li><strong>20%</strong> {t('tabungan dan investasi: dana darurat, tujuan, portofolio.', 'savings and investments: emergency fund, goals, portfolio.')}</li>
          </ul>
        </div>
      {/if}

      <div class="vw-settingrow">
        <div class="vw-settingrow__body">
          <span class="vw-settingrow__title">{t('Kelompok anggaran', 'Budget groups')}</span>
          <span class="v3-hint">{t('Tampilkan kelompok Kebutuhan, Keinginan, dan Tabungan di halaman Anggaran.', 'Show the Needs, Wants, and Savings grouping on the Budget page.')}</span>
        </div>
        <div class="vw-settingrow__control">
          <Switch
            bind:checked={groupsEnabled}
            label={t('Tampilkan kelompok anggaran', 'Show budget groups')}
            hideLabel
            disabled={!canEdit || !!savingKey}
            onchange={(e) => saveSetting('budget_groups_enabled', (e.currentTarget as HTMLInputElement).checked)}
          />
        </div>
      </div>

      <div class="vw-settingrow">
        <div class="vw-settingrow__body">
          <span class="vw-settingrow__title">{t('Tampilkan sisa anggaran', 'Show remaining budget')}</span>
          <span class="v3-hint">{t('Tampilkan sisa tiap anggaran di halaman Anggaran.', 'Show the remaining amount for each budget on the Budget page.')}</span>
        </div>
        <div class="vw-settingrow__control">
          <Switch
            bind:checked={showRemaining}
            label={t('Tampilkan sisa anggaran', 'Show remaining budget')}
            hideLabel
            disabled={!canEdit || !!savingKey}
            onchange={(e) => saveSetting('show_remaining', (e.currentTarget as HTMLInputElement).checked)}
          />
        </div>
      </div>

      <div class="vw-settingrow">
        <div class="vw-settingrow__body">
          <span class="vw-settingrow__title">{t('Peringatkan sebelum melewati anggaran', 'Warn before going over budget')}</span>
          <span class="v3-hint">{t('Tampilkan peringatan saat pengeluaran mendekati batas anggaran.', 'Show a warning when spending approaches the budget limit.')}</span>
        </div>
        <div class="vw-settingrow__control">
          <Switch
            bind:checked={warnBeforeOver}
            label={t('Peringatkan sebelum melewati anggaran', 'Warn before going over budget')}
            hideLabel
            disabled={!canEdit || !!savingKey}
            onchange={(e) => saveSetting('warn_before_over', (e.currentTarget as HTMLInputElement).checked)}
          />
        </div>
      </div>

      <div class="vw-settingrow">
        <div class="vw-settingrow__body">
          <span class="vw-settingrow__title">{t('Target dana darurat', 'Emergency fund target')}</span>
          <span class="v3-hint">{t('Tentukan berapa bulan pengeluaran yang perlu disisihkan. Bagian Dana darurat di halaman Aset & investasi memakai jumlah ini.', 'How many months of expenses to reserve. Used on the Assets & Investments page in the Emergency Fund tab.')}</span>
        </div>
        <div class="vw-settingrow__control">
          <div class="vw-monthpick" role="group" aria-label={t('Target dana darurat (bulan)', 'Emergency fund target (months)')}>
            {#each EMERGENCY_OPTIONS as m (m)}
              <button type="button" class="vw-monthpick__btn" aria-pressed={emergencyMonths === m} disabled={!canEdit || !!savingKey} onclick={() => saveSetting('emergency_months', m)}>
                {t(m + ' bulan', m + ' mo')}
              </button>
            {/each}
          </div>
        </div>
      </div>

      <div class="vw-savebar" role="status" aria-live="polite">
        {#if savingKey}
          <Icon name="refresh" size="sm" /><span>{t('Menyimpan preferensi…', 'Saving preferences…')}</span>
        {:else if saveStatus}
          <Icon name="check" size="sm" /><span>{saveStatus}</span>
        {:else}
          <span>{t('Perubahan tersimpan otomatis di perangkat ini dan disinkronkan ke server.', 'Changes are saved automatically on this device and synced to the server.')}</span>
        {/if}
      </div>
      <div class="v3-actions">
        <Button variant="secondary" size="sm" icon="landmark" href={base + '/aset'}>{t('Buka Aset & Investasi', 'Open Assets & Investments')}</Button>
      </div>
    </div>
  </section>

  <section class="vw-section" aria-labelledby="vw-pref-keamanan">
    <h2 class="bd-section-title" id="vw-pref-keamanan">{t('Keamanan aplikasi', 'App security')}</h2>
    <div class="v3-card v3-card--pad vw-stack">
      <div class="vw-settingrow" style="border-top:0;padding-top:0">
        <div class="vw-settingrow__body">
          <span class="vw-settingrow__title">{t('PIN aplikasi', 'App PIN')}</span>
          <span class="v3-hint">
            {#if pinEnabled}
              {t('PIN aktif. Layar kunci muncul saat aplikasi dimuat ulang. Layar ini juga muncul setelah ' + pinTimeout + ' menit tanpa aktivitas.', 'PIN is active. The lock screen appears after the app reloads or the session locks automatically after ' + pinTimeout + ' minutes of inactivity.')}
            {:else}
              {t('PIN belum aktif. Pasang PIN 4–6 digit untuk mengunci aplikasi di perangkat ini.', 'PIN is not active. Set a 4–6 digit PIN to lock the app on this device.')}
            {/if}
          </span>
        </div>
        <Badge tone={pinEnabled ? 'success' : 'neutral'}>{pinEnabled ? t('Aktif', 'Active') : t('Belum aktif', 'Not active')}</Badge>
      </div>

      <Alert tone="info" title={t('Layar kunci setelah muat ulang', 'Lock screen after reload')}>{t('Layar kunci PIN muncul saat halaman dimuat ulang atau aplikasi dibuka kembali. Siapkan kata sandi akunmu untuk mengubah atau menghapus PIN.', 'The PIN lock screen appears when the page reloads or the app is reopened. Have your account password ready to change or remove the PIN.')}</Alert>

      <form class="v3-sheet-form" onsubmit={(e) => { e.preventDefault(); void savePin(); }}>
        <h3 class="v3-sectitle v3-sectitle--sm">{pinEnabled ? t('Ubah PIN', 'Change PIN') : t('Pasang PIN', 'Set PIN')}</h3>
        {#if pinFormError}
          <Alert tone="error">{pinFormError}</Alert>
        {/if}
        <div class="v3-fields v3-fields--row">
          <Input label={t('PIN baru (4–6 digit)', 'New PIN (4–6 digits)')} type="password" inputmode="numeric" maxlength={6} autocomplete="new-password" bind:value={newPin} error={pinErrors.newPin} placeholder="••••" />
          <Input label={t('Ulangi PIN baru', 'Repeat new PIN')} type="password" inputmode="numeric" maxlength={6} autocomplete="new-password" bind:value={confirmPin} error={pinErrors.confirmPin} placeholder="••••" />
        </div>
        <div class="v3-fields v3-fields--row">
          <Input label={t('Kata sandi akun', 'Account password')} type="password" autocomplete="current-password" bind:value={pinPassword} error={pinErrors.password} placeholder={t('Kata sandi saat masuk', 'Sign-in password')} />
          <Select label={t('Kunci otomatis setelah', 'Auto-lock after')} bind:value={pinTimeoutValue} options={timeoutOptions} />
        </div>
        <div class="v3-actions">
          <Button type="submit" variant="primary" icon="lock" loading={pinSaving} disabled={pinSaving}>{pinEnabled ? t('Simpan PIN baru', 'Save new PIN') : t('Aktifkan PIN', 'Enable PIN')}</Button>
        </div>
      </form>

      {#if pinEnabled}
        <div class="v3-divider"></div>
        <form class="v3-sheet-form" onsubmit={(e) => { e.preventDefault(); askRemovePin(); }}>
          <h3 class="v3-sectitle v3-sectitle--sm">{t('Hapus PIN', 'Remove PIN')}</h3>
          <p class="v3-hint">{t('Setelah PIN dihapus, aplikasi tidak lagi meminta PIN saat dibuka.', 'After the PIN is removed, the app no longer asks for a PIN when opened.')}</p>
          {#if removeError}
            <Alert tone="error">{removeError}</Alert>
          {/if}
          <div class="v3-fields v3-fields--row">
            <Input label={t('Kata sandi akun', 'Account password')} type="password" autocomplete="current-password" bind:value={removePassword} placeholder={t('Kata sandi saat masuk', 'Sign-in password')} />
          </div>
          <div class="v3-actions">
            <Button type="submit" variant="danger" icon="trash" loading={removing} disabled={removing}>{t('Hapus PIN', 'Remove PIN')}</Button>
          </div>
        </form>
      {/if}
    </div>
  </section>

  <section class="vw-section" aria-labelledby="vw-pref-tautan">
    <h2 class="bd-section-title" id="vw-pref-tautan">{t('Tautan', 'Links')}</h2>
    <div class="bd-card">
      <a class="bd-item" href={base + '/ruang'}>
        <Icon name="users" size="sm" />
        <span class="bd-item__body"><span class="bd-item__title">{t('Kelola ruang & anggota', 'Manage spaces & members')}</span><span class="bd-item__sub">{t('Undang anggota, atur peran, dan kelola PIN ruang Bisnis.', 'Invite members, set roles, and manage the Business space PIN.')}</span></span>
        <Icon name="chevron-right" size="sm" class="bd-item__chev" />
      </a>
      <a class="bd-item" href={base + '/impor'}>
        <Icon name="paperclip" size="sm" />
        <span class="bd-item__body"><span class="bd-item__title">{t('Impor data', 'Import data')}</span><span class="bd-item__sub">{t('Unggah transaksi dari CSV atau Excel.', 'Upload transactions from CSV or Excel.')}</span></span>
        <Icon name="chevron-right" size="sm" class="bd-item__chev" />
      </a>
      <a class="bd-item" href={base + '/ekspor'}>
        <Icon name="download" size="sm" />
        <span class="bd-item__body"><span class="bd-item__title">{t('Ekspor data', 'Export data')}</span><span class="bd-item__sub">{t('Unduh cadangan dan laporan.', 'Download backups and reports.')}</span></span>
        <Icon name="chevron-right" size="sm" class="bd-item__chev" />
      </a>
      <a class="bd-item" href={base + '/keamanan'}>
        <Icon name="shield" size="sm" />
        <span class="bd-item__body"><span class="bd-item__title">{t('Keamanan akun', 'Account security')}</span><span class="bd-item__sub">{t('Ubah kata sandi, kelola sesi aktif, dan hapus akun.', 'Change your password, manage active sessions, and delete your account.')}</span></span>
        <Icon name="chevron-right" size="sm" class="bd-item__chev" />
      </a>
      <a class="bd-item" href={base + '/cadangan'}>
        <Icon name="archive" size="sm" />
        <span class="bd-item__body"><span class="bd-item__title">{t('Cadangan & admin', 'Backup & admin')}</span><span class="bd-item__sub">{t('Buat dan pulihkan cadangan basis data, atau migrasikan data dari Bendahara v2.', 'Database backup, restore, and migration from Bendahara v2.')}</span></span>
        <Icon name="chevron-right" size="sm" class="bd-item__chev" />
      </a>
      <a class="bd-item" href={base + '/profil'}>
        <Icon name="user" size="sm" />
        <span class="bd-item__body"><span class="bd-item__title">{t('Profil & pencapaian', 'Profile & achievements')}</span><span class="bd-item__sub">{t('Hari aktif berturut-turut, level, dan lencana.', 'Streak, level, and badges.')}</span></span>
        <Icon name="chevron-right" size="sm" class="bd-item__chev" />
      </a>
    </div>
    {#if isBusiness}
      <Alert tone="info" title={t('PIN ruang Bisnis', 'Business space PIN')}>
        {t(session.publicRole === 'owner' ? 'Kelola PIN organisasi di ' : 'Pengaturan PIN organisasi ada di ', 'The organization PIN is managed on the ')}<a class="bd-link" href={base + '/ruang'}>{t('Ruang & anggota', 'Space & members')}</a>{session.publicRole === 'owner' ? t('. Sebagai Owner, kamu bisa memasang atau menghapus PIN di sana.', ' page — as the Owner you can set or remove it there.') : t('. Hanya Owner yang bisa mengubah PIN.', ' page. Only the Owner can change it.')}
      </Alert>
    {/if}
  </section>
</div>

<ConfirmDialog
  bind:open={removeConfirmOpen}
  title={t('Hapus PIN aplikasi?', 'Remove app PIN?')}
  message={t('Layar kunci PIN tidak akan muncul lagi saat aplikasi dibuka. Kamu tetap bisa melindungi akun dengan kata sandi.', 'The PIN lock screen will no longer appear when the app is opened. You can still protect your account with a password.')}
  confirmLabel={t('Hapus PIN', 'Remove PIN')}
  cancelLabel={t('Batal', 'Cancel')}
  danger
  onconfirm={doRemovePin}
/>
