<script lang="ts">
  import { onMount } from 'svelte';
  import Button from '$lib/ui/Button.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Sheet from '$lib/ui/Sheet.svelte';
  import Input from '$lib/ui/Input.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Textarea from '$lib/ui/Textarea.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { formatDate } from '$lib/i18n/format';
  import {
    getAssets, createAsset, updateAsset, deleteAsset,
    type FixedAsset, type AssetSummary, type AssetPayload, type DepMethod
  } from './api';
  import {
    ASSET_CATEGORIES, DEP_METHOD_LABEL, assetCategoryLabel, depMethodLabel, baseCur, money, moneyField, parseMoneyField,
    parseDecimal, errorText
  } from './shared';
  import { t } from '$lib/i18n/lang.svelte';

  const readOnly = $derived(session.publicRole === 'viewer');
  const cur = $derived(baseCur());

  let items = $state<FixedAsset[]>([]);
  let summary = $state<AssetSummary | null>(null);
  let loading = $state(true);
  let loadError = $state('');

  async function load() {
    loading = true;
    loadError = '';
    try {
      const res = await getAssets();
      items = res.items ?? [];
      summary = res.summary ?? null;
    } catch (e) {
      loadError = errorText(e, t('Gagal memuat aset tetap.', 'Fixed assets could not be loaded.'));
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();
  });

  // ------------------------------------------------------------- form

  let sheetOpen = $state(false);
  let editing = $state<FixedAsset | null>(null);

  const categoryOptions = $derived.by(() => {
    const entries = Object.entries(ASSET_CATEGORIES);
    const current = editing?.category;
    if (current && !entries.some(([k]) => k === current)) {
      entries.push([current, current]);
    }
    return entries.map(([value]) => ({ value, label: assetCategoryLabel(value) }));
  });

  const depOptions = $derived(Object.entries(DEP_METHOD_LABEL).map(([value]) => ({ value, label: depMethodLabel(value) })));
  let saving = $state(false);
  let formError = $state('');
  let errors = $state<Record<string, string>>({});
  let name = $state('');
  let category = $state('properti');
  let purchaseValue = $state('');
  let purchaseDate = $state(session.today);
  let depMethod = $state<DepMethod>('straight_line');
  let depRate = $state('0');
  let usefulLife = $state('');
  let ownershipShare = $state('100');
  let currentValue = $state('');
  let note = $state('');

  function openCreate() {
    editing = null;
    name = '';
    category = 'properti';
    purchaseValue = '';
    purchaseDate = session.today;
    depMethod = 'straight_line';
    depRate = '0';
    usefulLife = '';
    ownershipShare = '100';
    currentValue = '';
    note = '';
    errors = {};
    formError = '';
    sheetOpen = true;
  }

  function openEdit(a: FixedAsset) {
    editing = a;
    name = a.name;
    category = a.category || 'lainnya';
    purchaseValue = a.purchase_value === 0 ? '0' : moneyField(a.purchase_value, cur);
    purchaseDate = a.purchase_date;
    depMethod = a.depreciation_method || 'none';
    depRate = String(a.depreciation_rate ?? 0);
    usefulLife = a.useful_life_months != null ? String(a.useful_life_months) : '';
    ownershipShare = String(a.ownership_share ?? 100);
    currentValue = a.current_value != null ? (a.current_value === 0 ? '0' : moneyField(a.current_value, cur)) : '';
    note = a.note ?? '';
    errors = {};
    formError = '';
    sheetOpen = true;
  }

  function validate(): AssetPayload | null {
    const errs: Record<string, string> = {};
    const cleanName = name.trim();
    if (!cleanName) errs.name = t('Nama aset wajib diisi.', 'Asset name is required.');
    else if (cleanName.length > 120) errs.name = t('Nama maksimal 120 karakter.', 'Name is at most 120 characters.');
    const pv = parseMoneyField(purchaseValue, cur);
    if (pv === null) errs.purchase_value = t('Harga perolehan wajib diisi.', 'Purchase cost is required.');
    else if (pv < 0) errs.purchase_value = t('Masukkan harga perolehan 0 atau lebih.', 'Purchase cost cannot be negative.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) errs.purchase_date = t('Tanggal pembelian wajib diisi.', 'Purchase date is required.');
    const rate = parseDecimal(depRate);
    let life: number | null = null;
    if (depMethod === 'straight_line') {
      if (usefulLife.trim() !== '') {
        const n = Number(usefulLife);
        if (!Number.isInteger(n) || n < 1 || n > 1200) errs.useful_life_months = t('Masukkan umur manfaat antara 1 dan 1200 bulan.', 'Useful life is 1–1200 months.');
        else life = n;
      } else if (rate === null || rate <= 0) {
        errs.useful_life_months = t('Isi umur manfaat atau tarif penyusutan.', 'Fill in the useful life or depreciation rate.');
      }
      if (rate !== null && (rate < 0 || rate > 100)) errs.depreciation_rate = t('Masukkan tarif penyusutan antara 0% dan 100%.', 'Rate is 0–100%.');
    } else if (depMethod === 'declining') {
      if (rate === null || rate <= 0 || rate > 100) errs.depreciation_rate = t('Masukkan tarif penyusutan lebih dari 0% dan maksimal 100%.', 'Rate must be 0–100% and greater than 0.');
    }
    const share = parseDecimal(ownershipShare);
    if (share === null || share <= 0 || share > 100) errs.ownership_share = t('Masukkan porsi kepemilikan lebih dari 0% dan maksimal 100%.', 'Ownership share is 0–100% (greater than 0).');
    let cv: number | null = null;
    if (currentValue.trim() !== '') {
      const v = parseMoneyField(currentValue, cur);
      if (v === null || v < 0) errs.current_value = t('Masukkan nilai kini 0 atau lebih.', 'Invalid current value.');
      else cv = v;
    }
    if (note.length > 1000) errs.note = t('Catatan maksimal 1000 karakter.', 'Note is at most 1000 characters.');
    errors = errs;
    if (Object.keys(errs).length) return null;
    return {
      name: cleanName,
      category: category || 'lainnya',
      purchase_value: pv as number,
      purchase_date: purchaseDate,
      depreciation_method: depMethod,
      depreciation_rate: depMethod === 'none' ? 0 : (rate ?? 0),
      useful_life_months: life,
      ownership_share: share as number,
      current_value: cv,
      note: note.trim()
    };
  }

  async function save() {
    if (saving) return;
    const payload = validate();
    if (!payload) return;
    saving = true;
    formError = '';
    try {
      if (editing) {
        await updateAsset(editing.id, payload);
        toast(t('Aset diperbarui.', 'Asset updated.'), { tone: 'success' });
      } else {
        await createAsset(payload);
        toast(t('Aset ditambahkan.', 'Asset added.'), { tone: 'success' });
      }
      sheetOpen = false;
      await load();
    } catch (e) {
      formError = errorText(e, t('Gagal menyimpan aset.', 'Asset could not be saved.'));
    } finally {
      saving = false;
    }
  }

  // ----------------------------------------------------------- delete

  let confirmOpen = $state(false);
  let deleting = $state<FixedAsset | null>(null);

  function askDelete(a: FixedAsset) {
    deleting = a;
    confirmOpen = true;
  }

  async function doDelete() {
    const target = deleting;
    if (!target) return;
    try {
      await deleteAsset(target.id);
      toast(t('Aset dihapus.', 'Asset deleted.'), { tone: 'success' });
      deleting = null;
      await load();
    } catch (e) {
      toast(errorText(e, t('Gagal menghapus aset.', 'Asset could not be deleted.')), { tone: 'error' });
    }
  }

  function depDetail(a: FixedAsset): string {
    if (a.depreciation_method === 'straight_line' && a.useful_life_months) return t(a.useful_life_months + ' bulan', a.useful_life_months + ' months');
    if (a.depreciation_method !== 'none') return t((a.depreciation_rate || 0) + '%/tahun', (a.depreciation_rate || 0) + '%/year');
    return '';
  }
</script>

<div class="vw-stack">
  <div class="vw-kpis">
    <div class="v3-card vw-kpi">
      <span class="vw-kpi__label">{t('Harga perolehan', 'Purchase cost')}</span>
      <strong class="vw-kpi__num bd-num">{money(summary?.purchase_total ?? 0)}</strong>
      <span class="vw-kpi__sub">{t((summary?.count ?? 0) + ' aset tetap', (summary?.count ?? 0) + ' fixed assets')}</span>
    </div>
    <div class="v3-card vw-kpi">
      <span class="vw-kpi__label">{t('Nilai kini', 'Current value')}</span>
      <strong class="vw-kpi__num bd-num">{money(summary?.current_total ?? 0)}</strong>
      <span class="vw-kpi__sub">{t('Setelah penyusutan', 'After depreciation')}</span>
    </div>
    <div class="v3-card vw-kpi">
      <span class="vw-kpi__label">{t('Porsi keluarga', 'Family share')}</span>
      <strong class="vw-kpi__num bd-num">{money(summary?.family_total ?? 0)}</strong>
      <span class="vw-kpi__sub">{t('Sesuai persentase kepemilikan', 'Based on ownership percentage')}</span>
    </div>
  </div>

  <div class="vw-sechead">
    <p class="v3-hint">{t('Catat properti, kendaraan, perhiasan, dan barang bernilai lain. Bendahara menghitung nilai kini dari penyusutan, kecuali jika kamu mengisinya sendiri.', 'Record property, vehicles, jewelry, and other valuable items. Current value is calculated automatically from depreciation or entered manually.')}</p>
    {#if !readOnly}
      <Button variant="primary" icon="plus" onclick={openCreate}>{t('Tambah aset', 'Add asset')}</Button>
    {/if}
  </div>

  <ModeState loading={loading} error={loadError} onretry={load} label={t('Memuat aset tetap…', 'Loading fixed assets…')} />

  {#if !loading && !loadError}
    {#if items.length === 0}
      <EmptyState
        icon="landmark"
        title={t('Belum ada aset tetap', 'No fixed assets yet')}
        body={t('Tambahkan aset seperti rumah, mobil, atau perhiasan untuk melihat nilai dan porsi keluargamu.', 'Add assets such as a house, car, or jewelry to see their value and your family share.')}
        actionLabel={readOnly ? undefined : t('Tambah aset', 'Add asset')}
        onaction={readOnly ? undefined : openCreate}
      />
    {:else}
      <div class="bd-card vw-tablecard">
        <div class="bd-table-wrap">
          <table class="bd-table vw-table">
            <caption class="bd-visually-hidden">{t('Daftar aset tetap', 'Fixed asset list')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('Aset', 'Asset')}</th>
                <th scope="col">{t('Perolehan', 'Cost')}</th>
                <th scope="col">{t('Penyusutan', 'Depreciation')}</th>
                <th scope="col" class="bd-num">{t('Umur', 'Age')}</th>
                <th scope="col" class="bd-num">{t('Nilai kini', 'Current value')}</th>
                <th scope="col" class="bd-num">{t('Porsi keluarga', 'Family share')}</th>
                {#if !readOnly}<th scope="col"><span class="bd-visually-hidden">{t('Aksi', 'Actions')}</span></th>{/if}
              </tr>
            </thead>
            <tbody>
              {#each items as a (a.id)}
                <tr>
                  <td>
                    <span class="vw-assetname__title">{a.name}</span>
                    <span class="vw-assetname__sub">{assetCategoryLabel(a.category)}{#if a.note} · {a.note}{/if}</span>
                  </td>
                  <td>
                    <span class="bd-num">{money(a.purchase_value)}</span>
                    <span class="vw-sub">{formatDate(a.purchase_date)}</span>
                  </td>
                  <td>
                    {depMethodLabel(a.depreciation_method)}
                    {#if depDetail(a)}<span class="vw-sub">{depDetail(a)}</span>{/if}
                  </td>
                  <td class="bd-num">{t(a.elapsed_months + ' bln', a.elapsed_months + ' mo')}</td>
                  <td class="bd-num">
                    {money(a.value)}
                    {#if a.current_value !== null}<span class="vw-sub">{t('nilai manual', 'manual value')}</span>{/if}
                  </td>
                  <td class="bd-num">
                    {money(a.family_value)}
                    <span class="vw-sub">{a.ownership_share}% {t('kepemilikan', 'ownership')}</span>
                  </td>
                  {#if !readOnly}
                    <td>
                      <div class="vw-rowactions">
                        <Button variant="ghost" size="sm" icon="edit" onclick={() => openEdit(a)} aria-label={t('Ubah ' + a.name, 'Edit ' + a.name)}>{t('Ubah', 'Edit')}</Button>
                        <Button variant="ghost" size="sm" icon="trash" onclick={() => askDelete(a)} aria-label={t('Hapus ' + a.name, 'Delete ' + a.name)}>{t('Hapus', 'Delete')}</Button>
                      </div>
                    </td>
                  {/if}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </div>
    {/if}
  {/if}
</div>

<Sheet bind:open={sheetOpen} title={editing ? t('Ubah aset tetap', 'Edit fixed asset') : t('Tambah aset tetap', 'Add fixed asset')} onclose={() => { formError = ''; errors = {}; }}>
  <form class="v3-sheet-form" onsubmit={(e) => { e.preventDefault(); void save(); }}>
    {#if formError}
      <div class="bd-alert bd-alert--error" role="alert">
        <span class="bd-alert__icon">!</span>
        <div class="bd-alert__body"><span>{formError}</span></div>
      </div>
    {/if}
    <Input label={t('Nama aset', 'Asset name')} bind:value={name} maxlength={120} required error={errors.name} placeholder={t('Contoh: Rumah Denpasar', 'Example: House in Denpasar')} />
    <div class="v3-fields v3-fields--row">
      <Select label={t('Kategori', 'Category')} bind:value={category} options={categoryOptions} />
      <Input label={t('Tanggal pembelian', 'Purchase date')} type="date" bind:value={purchaseDate} required error={errors.purchase_date} />
    </div>
    <MoneyInput label={t('Harga perolehan', 'Purchase cost')} bind:value={purchaseValue} currency={cur} required error={errors.purchase_value} />
    <Select label={t('Metode penyusutan', 'Depreciation method')} bind:value={depMethod} options={depOptions} />
    {#if depMethod !== 'none'}
      <div class="v3-fields v3-fields--row">
        {#if depMethod === 'straight_line'}
          <Input label={t('Umur manfaat (bulan)', 'Useful life (months)')} inputmode="numeric" bind:value={usefulLife} error={errors.useful_life_months} help={t('Jika memakai tarif penyusutan, biarkan umur manfaat kosong.', 'Leave blank if using a rate.')} placeholder={t('Contoh: 60', 'Example: 60')} />
        {/if}
        <Input label={t('Tarif penyusutan (%/tahun)', 'Depreciation rate (%/year)')} inputmode="decimal" bind:value={depRate} error={errors.depreciation_rate} placeholder="0" />
      </div>
    {/if}
    <div class="v3-fields v3-fields--row">
      <Input label={t('Porsi kepemilikan (%)', 'Ownership share (%)')} inputmode="decimal" bind:value={ownershipShare} required error={errors.ownership_share} help={t('Bagian keluarga atas aset ini.', 'The family\'s share of this asset.')} />
      <MoneyInput label={t('Nilai kini (opsional)', 'Current value (optional)')} bind:value={currentValue} currency={cur} error={errors.current_value} help={t('Jika kosong, Bendahara menghitung nilai kini dari penyusutan.', 'Leave blank to calculate from depreciation.')} />
    </div>
    <Textarea label={t('Catatan', 'Note')} bind:value={note} rows={2} maxlength={1000} error={errors.note} placeholder={t('Nomor sertifikat, lokasi, atau keterangan lain.', 'Certificate number, location, or other details.')} />  </form>

    {#snippet footer()}
      <Button variant="ghost" onclick={() => (sheetOpen = false)} disabled={saving}>{t('Batal', 'Cancel')}</Button>
      <span class="bd-spacer"></span>
      <Button variant="primary" loading={saving} disabled={saving} onclick={save}>{editing ? t('Simpan perubahan', 'Save changes') : t('Simpan aset', 'Save asset')}</Button>
    {/snippet}
</Sheet>

<ConfirmDialog
  bind:open={confirmOpen}
  title={t('Hapus aset tetap?', 'Delete fixed asset?')}
  message={deleting ? t('Bendahara akan menghapus aset "' + deleting.name + '" dari daftar.', 'The asset "' + deleting.name + '" will be deleted from the list.') : ''}
  confirmLabel={t('Hapus aset tetap', 'Delete')}
  danger
  onconfirm={doDelete}
  oncancel={() => (deleting = null)}
/>
