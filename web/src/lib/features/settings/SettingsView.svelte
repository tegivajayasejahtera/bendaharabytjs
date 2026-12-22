<script lang="ts">
  import { base } from '$app/paths';
  import { onMount } from 'svelte';
  import Choice from '$lib/ui/Choice.svelte';
  import Switch from '$lib/ui/Switch.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Sheet from '$lib/ui/Sheet.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Avatar from '$lib/ui/Avatar.svelte';
  import InstallHint from '$lib/ui/InstallHint.svelte';
  import ColourPicker from '$lib/ui/ColourPicker.svelte';
  import CurrencySettings from './CurrencySettings.svelte';
  import { prefs, type ThemePref } from '$lib/stores/prefs.svelte';
  import { hapticsSupported } from '$lib/motion/haptics';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { syncStatus } from '$lib/sync/status.svelte';
  import { sync } from '$lib/sync/engine';
  import { pwa } from '$lib/pwa.svelte';
  import { repo, type RepoOp } from '$lib/db/repo';
  import { avatarOp, compressAvatar, memberAvatar } from '$lib/features/setup/shared';
  import { relativeTime, formatBytes } from '$lib/i18n/format';
  import { COLOUR_NAMES } from '$lib/i18n/strings';
  import { t } from '$lib/i18n/lang.svelte';

  const COLOUR_NAMES_EN: Record<string, string> = {
    'cat-0': 'Grey', 'cat-1': 'Orange', 'cat-2': 'Green', 'cat-3': 'Blue', 'cat-4': 'Yellow', 'cat-5': 'Purple',
    'cat-6': 'Red', 'cat-7': 'Teal', 'cat-8': 'Pink', 'cat-9': 'Light green', 'cat-10': 'Brown', 'cat-11': 'Dark blue'
  };

  let theme = $state<string>(prefs.theme);
  let haptics = $state(prefs.haptics === 'on');
  let storage = $state('');
  let syncing = $state(false);
  let memberOpen = $state(false);
  let memberId = $state('');
  let mName = $state('');
  let mColour = $state('cat-3');
  let mError = $state('');
  /** Own profile photo (2026-12-12): same picker and storage as wizard step 2. */
  let mPhoto = $state<string | null>(null);
  let mPhotoSaved = $state<string | null>(null);
  let mBusy = $state(false);
  let mPhotoError = $state('');
  let photoInput: HTMLInputElement | undefined = $state();
  const isSelf = $derived(!!memberId && memberId === session.memberId);

  onMount(async () => {
    try {
      const e = await navigator.storage?.estimate?.();
      if (e?.usage !== undefined) storage = formatBytes(e.usage);
    } catch {
      /* ignore */
    }
  });

  $effect(() => {
    prefs.setTheme(theme as ThemePref);
  });
  $effect(() => {
    prefs.setHaptics(haptics);
  });

  function editMember(id: string) {
    const m = ledger.member(id);
    if (!m) return;
    memberId = id;
    mName = m.display_name;
    mColour = m.colour;
    mError = '';
    mPhoto = memberAvatar(id);
    mPhotoSaved = mPhoto;
    mPhotoError = '';
    memberOpen = true;
  }
  async function saveMember() {
    const n = mName.trim();
    if (!n || n.length > 30) return void (mError = t('Masukkan nama dengan 1–30 karakter.', 'Name must be 1–30 characters.'));
    if (ledger.members.some((m) => m.id !== memberId && m.colour === mColour)) return void (mError = t('Warna sudah dipakai anggota lain.', 'That colour is already used by another member.'));
    const ops: RepoOp[] = [{ entity: 'members', id: memberId, data: { display_name: n, colour: mColour } }];
    if (isSelf && mPhoto !== mPhotoSaved) ops.push(avatarOp(memberId, mPhoto));
    await repo.batch(ops);
    memberOpen = false;
    toast(t('Anggota diperbarui', 'Member updated'), { tone: 'success' });
  }
  async function onpickAvatar(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const f = el.files?.[0];
    el.value = '';
    if (!f) return;
    mPhotoError = '';
    mBusy = true;
    try {
      mPhoto = await compressAvatar(f);
    } catch (err) {
      mPhotoError = err instanceof Error ? err.message : t('Foto gagal diproses.', 'Photo could not be processed.');
    } finally {
      mBusy = false;
    }
  }
  async function syncNow() {
    syncing = true;
    await sync.runNow();
    syncing = false;
    toast(syncStatus.state === 'idle' ? t('Sudah disinkronkan', 'Synced') : t('Sinkronisasi belum berhasil', 'Sync failed'), { tone: syncStatus.state === 'idle' ? 'success' : 'warning' });
  }
</script>

<div class="bd-page" data-testid="settings">
  <section>
    <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Tampilan', 'Appearance')}</h2>
    <div class="bd-card bd-card--pad bd-page" style="gap:var(--space-1)">
      <Choice type="radio" name="theme" value="system" bind:group={theme} label={t('Ikuti sistem', 'System')} />
      <Choice type="radio" name="theme" value="light" bind:group={theme} label={t('Terang', 'Light')} />
      <Choice type="radio" name="theme" value="dark" bind:group={theme} label={t('Gelap', 'Dark')} />
      {#if hapticsSupported()}<Switch bind:checked={haptics} label={t('Getaran', 'Haptics')} help={t('Rasakan getaran ringan saat mengetuk dan saat menyimpan.', 'Subtle vibration on tap and save.')} />{/if}
    </div>
  </section>

  <section>
    <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Mata uang', 'Currency')}</h2>
    <CurrencySettings />
  </section>

  <section>
    <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Anggota', 'Members')}</h2>
    <div class="bd-card">
      {#each ledger.members as m (m.id)}
        <button type="button" class="bd-item" onclick={() => editMember(m.id)}>
          <Avatar name={m.display_name} colour={m.colour} src={memberAvatar(m.id) ?? undefined} />
          <span class="bd-item__body"><span class="bd-item__title">{m.display_name}</span><span class="bd-item__sub">{t(COLOUR_NAMES[m.colour], COLOUR_NAMES_EN[m.colour] ?? COLOUR_NAMES[m.colour])}</span></span>
          <Icon name="edit" size="sm" class="bd-item__chev" />
        </button>
      {/each}
      <div class="bd-item" style="cursor:default"><span class="bd-item__body"><span class="bd-item__sub">{t('Masuk sebagai ', 'Signed in as ')}{session.me?.member.display_name ?? '-'}</span></span></div>
    </div>
  </section>

  <section>
    <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Data', 'Data')}</h2>
    <div class="bd-card">
      <div class="bd-item" style="cursor:default"><span class="bd-item__body"><span class="bd-item__title">{t('Transaksi', 'Transactions')}</span></span><span class="bd-item__value">{ledger.transactions.length.toLocaleString('id-ID')}</span></div>
      {#if storage}<div class="bd-item" style="cursor:default"><span class="bd-item__body"><span class="bd-item__title">{t('Data di perangkat ini', 'Data on this device')}</span></span><span class="bd-item__value">{storage}</span></div>{/if}
      <div class="bd-item" style="cursor:default">
        <span class="bd-item__body"><span class="bd-item__title">{t('Status sinkronisasi', 'Sync status')}</span><span class="bd-item__sub" data-testid="sync-line">{t('Sinkronisasi terakhir: ', 'Last synced ')}{relativeTime(syncStatus.lastOkAt)} · {syncStatus.queued} {t('perubahan tertunda', 'queued')}</span></span>
        <Button size="sm" variant="secondary" loading={syncing} onclick={syncNow} data-testid="sync-now">{t('Sinkronkan sekarang', 'Sync now')}</Button>
      </div>
      <a class="bd-item" href={base + '/ekspor'}><span class="bd-item__body"><span class="bd-item__title">{t('Ekspor & cadangan', 'Export & backup')}</span></span><Icon name="chevron-right" size="sm" class="bd-item__chev" /></a>
      <a class="bd-item" href={base + '/setup?step=3&ulang=1'}><span class="bd-item__body"><span class="bd-item__title">{t('Ulangi panduan', 'Rerun setup')}</span><span class="bd-item__sub">{t('Ubah dompet, kartu, kategori, anggaran, dan target', 'Change accounts, cards, categories, budgets, and goals')}</span></span><Icon name="chevron-right" size="sm" class="bd-item__chev" /></a>
      <a class="bd-item" href={base + '/setup?sambutan=1&ulang=1'} data-testid="onboarding-review"><span class="bd-item__body"><span class="bd-item__title">{t('Panduan sambutan', 'Welcome guide')}</span><span class="bd-item__sub">{t('Tinjau data rumah tangga untuk anggota yang baru bergabung', 'Review the household data for a newly joined member')}</span></span><Icon name="chevron-right" size="sm" class="bd-item__chev" /></a>
    </div>
  </section>

  <section>
    <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Aplikasi', 'App')}</h2>
    <div class="bd-card">
      <div class="bd-item" style="cursor:default"><span class="bd-item__body"><span class="bd-item__title">{t('Versi', 'Version')}</span></span><span class="bd-item__value" data-testid="app-version">{session.me?.app_version ?? '-'}</span></div>
      {#if syncStatus.updateReady}
        <div class="bd-item" style="cursor:default"><span class="bd-item__body"><span class="bd-item__title">{t('Versi baru tersedia', 'New version available')}</span></span><Button size="sm" variant="primary" onclick={() => pwa.applyUpdate()}>{t('Muat ulang aplikasi', 'Reload app')}</Button></div>
      {/if}
    </div>
    <div style="margin-top:var(--space-3)"><InstallHint /></div>
  </section>
</div>

<Sheet bind:open={memberOpen} title={t('Ubah profil anggota', 'Edit member')}>
  <div class="bd-page" style="gap:var(--space-4)">
    {#if isSelf}
      <div class="bd-row" style="gap:var(--space-3);align-items:center">
        <Avatar name={mName} colour={mColour} src={mPhoto ?? undefined} size="lg" />
        <div class="bd-page" style="gap:var(--space-1)">
          <Button size="sm" variant="secondary" icon="camera" loading={mBusy} onclick={() => photoInput?.click()}>{t('Pilih foto', 'Choose photo')}</Button>
          {#if mPhoto}<Button size="sm" variant="ghost" icon="trash" onclick={() => (mPhoto = null)}>{t('Hapus foto', 'Remove photo')}</Button>{/if}
        </div>
      </div>
      <input bind:this={photoInput} type="file" accept="image/*" hidden onchange={onpickAvatar} data-testid="settings-avatar-input" />
      {#if mPhotoError}<span class="bd-error" role="alert">{mPhotoError}</span>{/if}
    {/if}
    <Input label={t('Nama tampilan', 'Display name')} bind:value={mName} error={mError} maxlength={30} />
    <div class="bd-field">
      <span class="bd-label">{t('Warna', 'Colour')}</span>
      <ColourPicker bind:value={mColour} ariaLabel={t('Warna anggota', 'Member colour')} />
    </div>
  </div>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (memberOpen = false)}>{t('Batal', 'Cancel')}</Button>
    <span class="bd-spacer"></span>
    <Button variant="primary" onclick={saveMember}>{t('Simpan', 'Save')}</Button>
  {/snippet}
</Sheet>
