<script lang="ts">
  import { session } from '$lib/stores/session.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Textarea from '$lib/ui/Textarea.svelte';
  import Switch from '$lib/ui/Switch.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import { updateSpace, setOrgPin, removeOrgPin, unlockOrg, type Space } from '$lib/features/v3-modes/api';
  import {
    baseCur, money, parseMoneyField, moneyField, errorText, initialsOf, isOwnerNow, fileToLogoDataUrl
  } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  let { space, onupdated }: { space: Space; onupdated: (s: Space) => void } = $props();

  // Capture the initial values once; the parent keys this component by space id.
  // svelte-ignore state_referenced_locally
  const initial = $state.snapshot(space) as Space;
  const cur = initial.base_currency || baseCur();
  const profile = initial.profile ?? {};

  let name = $state(initial.name ?? '');
  let logo = $state(initial.logo ?? '');
  let businessType = $state(profile.business_type ?? '');
  let address = $state(profile.address ?? '');
  let phone = $state(profile.phone ?? '');
  let website = $state(profile.website ?? '');
  let description = $state(profile.description ?? '');
  let reviewThresholdText = $state(moneyField(Number(initial.review_threshold ?? 0), cur));
  let approvalRequired = $state(!!initial.approval_required);
  let approvalThresholdText = $state(moneyField(Number(initial.approval_threshold ?? 0), cur));

  let saveError = $state('');
  let saving = $state(false);
  let logoBusy = $state(false);
  let logoError = $state('');

  const owner = $derived(space.mode === 'business' && (isOwnerNow() || space.is_owner === true));
  const canEdit = $derived(space.mode === 'couple' || isOwnerNow() || space.is_owner === true);
  const pinEnabled = $derived(space.org_pin_enabled === true);

  async function onLogoPick(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    logoBusy = true;
    logoError = '';
    try {
      logo = await fileToLogoDataUrl(file);
    } catch (err) {
      logoError = errorText(err, t('Gagal memproses logo.', 'The logo could not be processed.'));
    } finally {
      logoBusy = false;
    }
  }

  function readThreshold(text: string): number | null {
    if (!text.trim()) return 0;
    const parsed = parseMoneyField(text, cur);
    if (parsed === null || !Number.isInteger(parsed) || parsed < 0) return null;
    return parsed;
  }

  async function save() {
    if (saving) return;
    saveError = '';
    const cleanName = name.trim();
    if (!cleanName) {
      saveError = t('Nama ruang wajib diisi.', 'Space name is required.');
      return;
    }
    if (cleanName.length > 60) {
      saveError = t('Nama ruang maksimal 60 karakter.', 'Space name is at most 60 characters.');
      return;
    }
    if (logo && logo.length > 120000) {
      saveError = t('Logo terlalu besar. Pilih gambar lain atau hapus logo.', 'The logo is too large. Choose another image or remove the logo.');
      return;
    }
    const patch: Record<string, unknown> = { name: cleanName, logo };

    if (space.mode === 'couple') {
      const threshold = readThreshold(reviewThresholdText);
      if (threshold === null) {
        saveError = t('Batas nominal untuk konfirmasi tidak valid.', 'Invalid confirmation threshold.');
        return;
      }
      patch.review_threshold = threshold;
    }

    if (space.mode === 'business') {
      const prof = {
        business_type: businessType.trim().slice(0, 300),
        address: address.trim().slice(0, 300),
        phone: phone.trim().slice(0, 300),
        website: website.trim().slice(0, 300),
        description: description.trim().slice(0, 300)
      };
      if (JSON.stringify(prof).length > 4000) {
        saveError = t('Profil usaha terlalu panjang. Persingkat isi profil.', 'The business profile is too long. Shorten the fields.');
        return;
      }
      const threshold = readThreshold(approvalThresholdText);
      if (threshold === null) {
        saveError = t('Batas nominal untuk persetujuan tidak valid.', 'Invalid approval threshold.');
        return;
      }
      patch.profile = prof;
      patch.approval_required = approvalRequired;
      patch.approval_threshold = threshold;
    }

    saving = true;
    try {
      const res = await updateSpace(space.id, patch);
      onupdated(res.space);
      toast(t('Pengaturan ruang disimpan.', 'Space settings saved.'), { tone: 'success' });
    } catch (e) {
      saveError = errorText(e, t('Gagal menyimpan pengaturan ruang.', 'Space settings could not be saved.'));
    } finally {
      saving = false;
    }
  }

  // --------------------------------------------------------------- PIN

  let pin = $state('');
  let pinBusy = $state(false);
  let pinError = $state('');
  let confirmRemovePin = $state(false);

  function onPinInput(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const v = el.value.replace(/\D/g, '').slice(0, 6);
    pin = v;
    el.value = v;
    if (pinError) pinError = '';
  }

  async function savePin() {
    if (pinBusy) return;
    if (!/^\d{6}$/.test(pin)) {
      pinError = t('Masukkan PIN 6 digit.', 'The PIN must be 6 digits.');
      return;
    }
    pinBusy = true;
    pinError = '';
    try {
      await setOrgPin(space.id, pin);
      let unlocked = false;
      try {
        await unlockOrg(space.id, pin);
        unlocked = true;
      } catch {
        unlocked = false;
      }
      const me = session.me;
      if (me) {
        if (me.org_pin) {
          me.org_pin.required = true;
          me.org_pin.unlocked = unlocked;
        } else {
          me.org_pin = { required: true, unlocked };
        }
        if (me.ledger) me.ledger.org_pin_enabled = true;
      }
      onupdated({ ...space, org_pin_enabled: true });
      pin = '';
      toast(unlocked ? t('PIN organisasi aktif. Simpan PIN di tempat aman.', 'Organization PIN enabled. Keep the PIN safe.') : t('PIN organisasi aktif. Masukkan PIN untuk membuka ruang.', 'Organization PIN enabled. Enter the PIN to open the space.'), { tone: 'success' });
    } catch (e) {
      pinError = errorText(e, t('Gagal menyimpan PIN organisasi.', 'Organization PIN could not be saved.'));
    } finally {
      pinBusy = false;
    }
  }

  async function doRemovePin() {
    try {
      await removeOrgPin(space.id);
      const me = session.me;
      if (me) {
        if (me.org_pin) {
          me.org_pin.required = false;
          me.org_pin.unlocked = true;
        }
        if (me.ledger) me.ledger.org_pin_enabled = false;
      }
      onupdated({ ...space, org_pin_enabled: false });
      toast(t('PIN organisasi dihapus.', 'Organization PIN removed.'), { tone: 'success' });
    } catch (e) {
      pinError = errorText(e, t('Gagal menghapus PIN organisasi.', 'Organization PIN could not be removed.'));
      toast(errorText(e, t('Gagal menghapus PIN organisasi.', 'Organization PIN could not be removed.')), { tone: 'error' });
    }
  }
</script>

{#if !canEdit}
  <section class="v3-card" aria-label={t('Pengaturan ruang', 'Space settings')}>
    <div class="v3-sechead">
      <h2 class="v3-sectitle">{t('Pengaturan ruang', 'Space settings')}</h2>
      <Badge tone="neutral"><Icon name="lock" size="sm" /> {t('Hanya Owner', 'Owner only')}</Badge>
    </div>
    <div class="v3-row" style="flex-wrap:nowrap">
      {#if space.logo}
        <img class="v3-logo" src={space.logo} alt={t('Logo ', 'Logo ') + space.name} />
      {:else}
        <span class="v3-logo-fallback" aria-hidden="true">{initialsOf(space.name)}</span>
      {/if}
      <div class="v3-li__body">
        <span class="v3-li__title" style="font-family:var(--font-display);font-size:var(--text-h5-size)">{space.name}</span>
        <span class="v3-li__sub">{t('Hanya Owner yang dapat mengubah nama, logo, profil, dan aturan ruang bisnis.', 'Only the Owner can change the name, logo, profile, and rules of a business space.')}</span>
      </div>
    </div>
    <div class="v3-fields">
      <div class="v3-kv"><span>{t('Jenis usaha', 'Business type')}</span><span>{businessType || '—'}</span></div>
      <div class="v3-kv"><span>{t('Telepon', 'Phone')}</span><span>{phone || '—'}</span></div>
      <div class="v3-kv"><span>{t('Situs web', 'Website')}</span><span>{website || '—'}</span></div>
      <div class="v3-kv"><span>{t('Alamat', 'Address')}</span><span>{address || '—'}</span></div>
      <div class="v3-kv"><span>{t('Persetujuan Owner', 'Owner approval')}</span><span>{space.approval_required ? t('Aktif', 'Active') : t('Nonaktif', 'Inactive')}</span></div>
      <div class="v3-kv"><span>{t('Batas nominal untuk persetujuan', 'Approval threshold')}</span><span>{Number(space.approval_threshold ?? 0) > 0 ? money(Number(space.approval_threshold ?? 0), cur) : t('Semua transaksi', 'All transactions')}</span></div>
      <div class="v3-kv"><span>{t('PIN organisasi', 'Organization PIN')}</span><span>{pinEnabled ? t('Aktif', 'Active') : t('Nonaktif', 'Inactive')}</span></div>
    </div>
  </section>
{:else}
  <section class="v3-card" aria-label={t('Pengaturan ruang', 'Space settings')}>
    <div class="v3-sechead">
      <h2 class="v3-sectitle">{t('Pengaturan ruang', 'Space settings')}</h2>
      <Badge tone="neutral">{space.mode === 'couple' ? t('Ruang Pasangan', 'Couple Space') : space.mode === 'business' ? (owner ? t('Owner', 'Owner') : t('Bisnis', 'Business')) : t('Ruang Pribadi', 'Personal Space')}</Badge>
    </div>

    {#if saveError}
      <div class="bd-alert bd-alert--error" role="alert">
        <Icon name="error" class="bd-alert__icon" />
        <div class="bd-alert__body"><span>{saveError}</span></div>
      </div>
    {/if}

    <form class="v3-fields" onsubmit={(e) => { e.preventDefault(); void save(); }}>
      <!-- Identity -->
      <div class="v3-fields">
        <h3 class="v3-sectitle v3-sectitle--sm">{t('Identitas ruang', 'Space identity')}</h3>
        <Input label={t('Nama ruang', 'Space name')} bind:value={name} maxlength={60} required placeholder={space.mode === 'couple' ? t('Contoh: Rumah Kami', 'Example: Our Home') : t('Contoh: Usaha Kami', 'Example: Our Business')} />

        <div class="v3-fields">
          <span class="bd-label">{t('Logo ruang', 'Space logo')}</span>
          <div class="v3-row" style="flex-wrap:nowrap;align-items:flex-start">
            {#if logo}
              <img class="v3-logo" src={logo} alt={t('Pratinjau logo ' + (name || 'ruang'), 'Logo preview ' + (name || 'space'))} />
            {:else}
              <span class="v3-logo-fallback" aria-hidden="true">{initialsOf(name || 'Ruang')}</span>
            {/if}
            <div class="v3-fields" style="flex:1;min-width:0">
              <input
                id="ruang-logo-input"
                class="bd-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label={t('Pilih berkas logo ruang', 'Choose space logo file')}
                onchange={onLogoPick}
                disabled={logoBusy}
              />
              <div class="v3-actions">
                {#if logo}
                  <Button variant="ghost" size="sm" icon="trash" onclick={() => (logo = '')} disabled={logoBusy}>{t('Hapus logo', 'Remove logo')}</Button>
                {/if}
                {#if logoBusy}<span class="v3-note">{t('Mengolah gambar…', 'Processing image…')}</span>{/if}
              </div>
              {#if logoError}
                <span class="bd-error" role="alert">{logoError}</span>
              {/if}
              <span class="v3-note">{t('Pilih gambar PNG, JPG, atau WebP. Bendahara mengecilkan ukuran berkas logo hingga maksimal 120 KB.', 'PNG, JPG, or WebP. The image is shrunk automatically so the logo is ≤ 120 KB.')}</span>
            </div>
          </div>
        </div>
      </div>

      {#if space.mode === 'business'}
        <hr class="v3-divider" />
        <div class="v3-fields">
          <h3 class="v3-sectitle v3-sectitle--sm">{t('Profil usaha', 'Business profile')}</h3>
          <div class="v3-fields--row">
            <Input label={t('Jenis usaha', 'Business type')} bind:value={businessType} maxlength={300} placeholder={t('Contoh: Pengelolaan villa', 'Example: Villa management')} />
            <Input label={t('Telepon', 'Phone')} bind:value={phone} maxlength={300} placeholder={t('Contoh: 0361 123456', 'Example: 0361 123456')} />
          </div>
          <Input label={t('Situs web', 'Website')} bind:value={website} maxlength={300} placeholder="https://contoh.com" />
          <Textarea label={t('Alamat', 'Address')} bind:value={address} rows={2} maxlength={300} placeholder={t('Alamat usaha atau kantor', 'Business or office address')} />
          <Textarea label={t('Deskripsi singkat', 'Short description')} bind:value={description} rows={3} maxlength={300} placeholder={t('Jelaskan usaha ini secara singkat', 'Briefly describe this business')} />
        </div>
      {/if}

      <hr class="v3-divider" />

      <!-- Rules -->
      <div class="v3-fields">
        <h3 class="v3-sectitle v3-sectitle--sm">{space.mode === 'couple' ? t('Aturan pasangan', 'Couple rules') : t('Aturan persetujuan', 'Approval rules')}</h3>
        {#if space.mode === 'couple'}
          <MoneyInput
            label={t('Batas nominal untuk konfirmasi transaksi besar', 'Large transaction confirmation threshold')}
            bind:value={reviewThresholdText}
            currency={cur}
            placeholder="0"
            help={t('Menu Konfirmasi menampilkan transaksi pasanganmu yang mencapai atau melebihi batas ini. Tandai transaksi sebagai sudah dilihat atau beri apresiasi di menu itu. Isi 0 untuk mematikan konfirmasi.', 'Your partner\'s transactions at or above this amount appear in the Confirmation menu to be marked as seen or appreciated. Enter 0 to turn this off.')}
          />
          <p class="v3-note">{t('Pasanganmu tetap bisa melihat semua transaksi. Batas nominal ini hanya menentukan transaksi yang perlu konfirmasi.', 'Your partner can still see all transactions. This threshold only determines which transactions ask for confirmation.')}</p>
        {:else}
          <Switch
            bind:checked={approvalRequired}
            label={t('Perlu persetujuan Owner', 'Require Owner approval')}
            help={t('Jika pengaturan ini aktif, transaksi anggota menunggu persetujuan Owner. Bendahara baru memasukkan transaksi tersebut ke saldo dan laporan setelah Owner menyetujuinya.', 'When active, member transactions wait for Owner approval before counting toward balances and reports.')}
          />
          <MoneyInput
            label={t('Batas nominal untuk persetujuan', 'Approval threshold')}
            bind:value={approvalThresholdText}
            currency={cur}
            placeholder="0"
            disabled={!approvalRequired}
            help={t('Owner harus menyetujui transaksi anggota dengan nominal sebesar batas ini atau lebih. Isi 0 agar Owner harus menyetujui semua transaksi anggota.', 'Member transactions at or above this amount need approval. Enter 0 so every member transaction needs approval.')}
          />
          <p class="v3-note">{t('Transaksi Owner tidak perlu persetujuan. Owner bisa mengubah pengaturan ini kapan saja.', 'The Owner\'s own transactions do not need approval. These settings can be changed at any time.')}</p>
        {/if}
      </div>

      <div class="v3-actions">
        <Button variant="primary" icon="check" loading={saving} disabled={saving || logoBusy} onclick={save}>{t('Simpan pengaturan', 'Save settings')}</Button>
        {#if logoBusy}<span class="v3-note">{t('Tunggu proses gambar selesai…', 'Wait for the image processing to finish…')}</span>{/if}
      </div>
    </form>

    {#if owner}
      <hr class="v3-divider" />
      <div class="v3-fields">
        <div class="v3-sechead">
          <h3 class="v3-sectitle v3-sectitle--sm"><Icon name="lock" size="sm" /> {t('PIN organisasi', 'Organization PIN')}</h3>
          <Badge tone={pinEnabled ? 'success' : 'neutral'}>{pinEnabled ? t('Aktif', 'Active') : t('Nonaktif', 'Inactive')}</Badge>
        </div>
        <p class="v3-hint">
          {t('PIN organisasi 6 digit melindungi data ruang Bisnis. Jika PIN aktif, siapa pun harus memasukkan PIN untuk membuka ruang ini di perangkat atau sesi baru. Simpan PIN di tempat aman. PIN tidak bisa dilihat lagi.', 'The 6-digit organization PIN protects Business space data. When active, anyone opening this space on a new device or session must enter the PIN. Keep the PIN safe because it cannot be viewed again.')}
        </p>
        {#if pinError}
          <div class="bd-alert bd-alert--error" role="alert">
            <Icon name="error" class="bd-alert__icon" />
            <div class="bd-alert__body"><span>{pinError}</span></div>
          </div>
        {/if}
        <form class="v3-inline-edit" onsubmit={(e) => { e.preventDefault(); void savePin(); }}>
          <div class="bd-field" style="flex:1 1 180px">
            <label class="bd-label" for="ruang-org-pin">{pinEnabled ? t('PIN organisasi baru', 'New organization PIN') : t('PIN organisasi', 'Organization PIN')}</label>
            <input
              id="ruang-org-pin"
              class="bd-input bd-num"
              type="password"
              inputmode="numeric"
              autocomplete="new-password"
              maxlength="6"
              placeholder={t('6 digit angka', '6 digits')}
              value={pin}
              oninput={onPinInput}
              style="letter-spacing:.22em"
            />
          </div>
          <Button variant="secondary" icon="lock" loading={pinBusy} disabled={pinBusy || pin.length !== 6} onclick={savePin}>{pinEnabled ? t('Ubah PIN', 'Change PIN') : t('Atur PIN', 'Set PIN')}</Button>
          {#if pinEnabled}
            <Button variant="ghost" icon="trash" disabled={pinBusy} onclick={() => (confirmRemovePin = true)}>{t('Hapus PIN', 'Remove PIN')}</Button>
          {/if}
        </form>
      </div>
    {/if}
  </section>

  <ConfirmDialog
    bind:open={confirmRemovePin}
    title={t('Hapus PIN organisasi?', 'Remove organization PIN?')}
    message={t('Setelah PIN dihapus, orang yang punya akses ke ruang Bisnis ini bisa membuka datanya tanpa PIN.', 'Without a PIN, anyone with access to this Business space can open its data without PIN verification.')}
    confirmLabel={t('Hapus PIN', 'Remove PIN')}
    danger
    onconfirm={doRemovePin}
  />
{/if}
