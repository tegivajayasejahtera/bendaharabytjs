<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Switch from '$lib/ui/Switch.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import ColourPicker from '$lib/ui/ColourPicker.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import DraftBanner from '$lib/features/drafts/DraftBanner.svelte';
  import { clearDraft } from '$lib/features/drafts/drafts';
  import { draftKey, persistDraft, resumeDraft, type FormSnapshot } from '$lib/features/drafts/snapshot';
  import { PICKER_ICONS } from '$lib/ui/icons/registry';
  import { repo } from '$lib/db/repo';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import type { CategoryKind } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let {
    open = $bindable(false), categoryId = null, kind = 'expense', parentId = null, onsaved
  }: { open?: boolean; categoryId?: string | null; kind?: CategoryKind; parentId?: string | null; onsaved?: (id: string) => void } = $props();

  const existing = $derived(categoryId ? ledger.category(categoryId) : undefined);
  const hasChildren = $derived(!!existing && ledger.categories.some((c) => c.parent_id === existing.id));
  const system = $derived(!!existing?.system_key);
  let name = $state('');
  let icon = $state('circle-ellipsis');
  let colour = $state('cat-0');
  let parent = $state('');
  let archived = $state(false);
  let error = $state('');
  let confirmDelete = $state(false);

  // Draft (feedback 11): an interrupted category sheet reopens with the name/icon/colour picked.
  const draftName = $derived(draftKey('kategori', categoryId));
  let baseline: FormSnapshot = {};
  let hydrated = $state(false);
  let restored = $state(false);
  let wasOpen = false;
  let loadToken = 0;

  function snapshot(): FormSnapshot {
    return { name, icon, colour, parent, archived };
  }

  function reset() {
    error = '';
    name = existing?.name ?? '';
    icon = existing?.icon ?? (parentId ? (ledger.category(parentId)?.icon ?? 'circle-ellipsis') : 'circle-ellipsis');
    colour = existing?.colour ?? (parentId ? (ledger.category(parentId)?.colour ?? 'cat-0') : 'cat-3');
    parent = existing ? (existing.parent_id ?? '') : (parentId ?? '');
    archived = !!existing?.archived;
    baseline = snapshot();
  }

  function applyDraft(d: FormSnapshot) {
    const s = { ...baseline, ...d };
    name = String(s.name ?? '');
    icon = String(s.icon ?? 'circle-ellipsis');
    colour = String(s.colour ?? 'cat-0');
    parent = String(s.parent ?? '');
    archived = typeof s.archived === 'boolean' ? s.archived : false;
  }

  function startNew() {
    reset();
    restored = false;
    hydrated = true;
    clearDraft(draftName);
  }

  $effect(() => {
    if (open) {
      if (wasOpen) return;
      wasOpen = true;
      hydrated = false;
      restored = false;
      reset();
      const token = ++loadToken;
      void resumeDraft<FormSnapshot>(draftName, baseline).then((d) => {
        if (token !== loadToken || !open) return;
        if (d) {
          applyDraft(d);
          restored = true;
        }
        hydrated = true;
      });
      return;
    }
    if (!wasOpen) return;
    wasOpen = false;
    hydrated = false;
    restored = false;
    clearDraft(draftName);
  });

  $effect(() => {
    if (!hydrated || !open) return;
    persistDraft(draftName, snapshot(), baseline);
  });

  const k = $derived(existing?.kind ?? kind);
  const parentOptions = $derived([
    { value: '', label: t('Jadikan kategori utama', 'No parent (top-level category)') },
    ...ledger.categories.filter((c) => c.kind === k && !c.parent_id && !c.archived && c.id !== existing?.id).map((c) => ({ value: c.id, label: c.name }))
  ]);

  async function save() {
    const n = name.trim();
    if (!n) return void (error = t('Isi nama kategori.', 'Category name is required.'));
    if (n.length > 60) return void (error = t('Nama maksimal 60 karakter.', 'Name is at most 60 characters.'));
    if (ledger.categories.some((c) => c.id !== existing?.id && c.kind === k && c.parent_id === (parent || null) && c.name.toLowerCase() === n.toLowerCase())) {
      return void (error = t('Nama kategori sudah dipakai.', 'Category name is already in use.'));
    }
    const siblings = ledger.categories.filter((c) => c.kind === k && c.parent_id === (parent || null));
    const data: Record<string, unknown> = { name: n, icon, colour, kind: k, parent_id: parent || null, archived: archived ? 1 : 0 };
    if (!existing) data.sort = siblings.reduce((m, c) => Math.max(m, c.sort), 0) + 10;
    if (hasChildren) data.parent_id = null;
    const saved = await repo.save('categories', { ...(existing ? { id: existing.id } : {}), ...data });
    clearDraft(draftName);
    open = false;
    toast(t('Kategori tersimpan', 'Category saved'), { tone: 'success' });
    onsaved?.(String((saved as any).id ?? existing?.id ?? ''));
  }
  async function del() {
    if (!existing) return;
    const kids = ledger.categories.filter((c) => c.parent_id === existing.id);
    await repo.batch([...kids, existing].map((c) => ({ entity: 'categories' as const, id: c.id, delete: true })));
    open = false;
    toast(t('Kategori dihapus', 'Category deleted'));
  }
</script>

<Sheet bind:open title={existing ? t('Ubah kategori', 'Edit category') : parentId ? t('Tambah subkategori', 'Add subcategory') : t('Tambah kategori', 'Add category')}>
  <div class="bd-page" style="gap:var(--space-4)" data-testid="category-form">
    {#if restored}<DraftBanner onrestart={startNew} />{/if}
    <Input label={t('Nama', 'Name')} bind:value={name} {error} required maxlength={60} />
    {#if !hasChildren && !system}<Select label={t('Kategori induk', 'Parent')} bind:value={parent} options={parentOptions} />{/if}
    <div class="bd-field">
      <span class="bd-label">{t('Ikon', 'Icon')}</span>
      <div class="bd-chips" style="flex-wrap:wrap">
        {#each PICKER_ICONS as i (i)}
          <button type="button" class="bd-chip" aria-pressed={icon === i} aria-label={i} onclick={() => (icon = i)} style="padding:0 var(--space-2)"><Icon name={i} size="sm" /></button>
        {/each}
      </div>
    </div>
    <div class="bd-field">
      <span class="bd-label">{t('Warna', 'Colour')}</span>
      <ColourPicker bind:value={colour} />
    </div>
    <div class="bd-row"><Disc {icon} {colour} /><span class="bd-muted">{t('Pratinjau', 'Preview')}</span></div>
    {#if existing && !system}
      <Switch bind:checked={archived} label={t('Sembunyikan', 'Hide')} help={t('Kategori ini tidak muncul saat mencatat transaksi. Riwayat transaksi tetap ada.', 'Hidden while recording; older history stays.')} />
      <Button variant="ghost" icon="trash" class="danger-text" onclick={() => (confirmDelete = true)}>{t('Hapus kategori', 'Delete category')}</Button>
    {:else if system}
      <p class="bd-caption">{t('Kategori sistem tidak bisa dihapus atau disembunyikan.', 'System categories cannot be deleted or hidden.')}</p>
    {/if}
  </div>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (open = false)}>{t('Batal', 'Cancel')}</Button>
    <span class="bd-spacer"></span>
    <Button variant="primary" onclick={save} data-testid="category-save">{t('Simpan', 'Save')}</Button>
  {/snippet}
</Sheet>
<ConfirmDialog
  bind:open={confirmDelete} title={t('Hapus kategori?', 'Delete category?')} confirmLabel={t('Hapus kategori', 'Delete')} danger onconfirm={del}
  message={hasChildren ? t('Subkategori juga akan dihapus. Transaksi lama tetap ada dan menampilkan "(dihapus)".', 'Its subcategories are deleted too. Old transactions stay and show "(deleted)".') : t('Transaksi lama tetap ada dan menampilkan "(dihapus)".', 'Old transactions stay and show "(deleted)".')}
/>
