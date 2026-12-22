<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import { onMount } from 'svelte';
  import { pageTitle } from '$lib/i18n/strings';
  import { session } from '$lib/stores/session.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Sheet from '$lib/ui/Sheet.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Textarea from '$lib/ui/Textarea.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import {
    getInfoItems, createInfo, updateInfo, deleteInfo,
    type InfoItem, type InfoInput
  } from '$lib/features/v3-modes/api';
  import { errorText, initialsOf, copyText, shortDate, dateOf } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  const CATEGORIES = $derived([
    { value: 'catatan', label: t('Catatan', 'Note'), icon: 'book' },
    { value: 'kontak', label: t('Kontak', 'Contact'), icon: 'phone' },
    { value: 'nomor pelanggan', label: t('Nomor pelanggan', 'Customer number'), icon: 'receipt' },
    { value: 'dokumen', label: t('Dokumen', 'Document'), icon: 'document' },
    { value: 'lainnya', label: t('Lainnya', 'Other'), icon: 'tag' }
  ]);

  let items = $state<InfoItem[]>([]);
  let loading = $state(true);
  let loadError = $state('');
  let query = $state('');
  let categoryFilter = $state('all');

  const categoryOptions = $derived(CATEGORIES.map((c) => ({ value: c.value, label: c.label })));
  const visibilityOptions = $derived([
    { value: 'shared', label: t('Bersama — pasangan bisa melihat', 'Shared — visible to partner') },
    { value: 'private', label: t('Hanya saya — pribadi', 'Only me — private') }
  ]);

  function categoryLabel(cat: string): string {
    const c = CATEGORIES.find((x) => x.value === cat);
    if (c) return c.label;
    const raw = String(cat || '').replace(/[-_]/g, ' ').trim();
    return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : t('Catatan', 'Note');
  }

  function categoryIcon(cat: string): string {
    return CATEGORIES.find((x) => x.value === cat)?.icon ?? 'tag';
  }

  function ownerName(it: InfoItem): string {
    return it.owner_name || ledger.member(it.owner_member_id)?.display_name || t('Anggota', 'Member');
  }

  function isMine(it: InfoItem): boolean {
    return it.owner_member_id === session.memberId;
  }

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => {
      if (categoryFilter !== 'all' && i.category !== categoryFilter) return false;
      if (!q) return true;
      return [i.title, i.content, i.contact, i.category, categoryLabel(i.category), ownerName(i)]
        .some((s) => String(s ?? '').toLowerCase().includes(q));
    });
  });

  async function load() {
    loading = true;
    loadError = '';
    try {
      items = await getInfoItems();
    } catch (e) {
      loadError = errorText(e, t('Info penting tidak dapat dimuat.', 'Important info could not be loaded.'));
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();
  });

  // ------------------------------------------------------------- form

  let sheetOpen = $state(false);
  let editing = $state<InfoItem | null>(null);
  let saving = $state(false);
  let formError = $state('');
  let title = $state('');
  let category = $state('catatan');
  let content = $state('');
  let contact = $state('');
  let visibility = $state('shared');
  let errors = $state<{ title?: string; content?: string; contact?: string }>({});

  function openCreate() {
    editing = null;
    title = '';
    category = 'catatan';
    content = '';
    contact = '';
    visibility = 'shared';
    errors = {};
    formError = '';
    sheetOpen = true;
  }

  function openEdit(it: InfoItem) {
    editing = it;
    title = it.title;
    category = it.category || 'catatan';
    content = it.content ?? '';
    contact = it.contact ?? '';
    visibility = it.visibility === 'private' ? 'private' : 'shared';
    errors = {};
    formError = '';
    sheetOpen = true;
  }

  function validate(): InfoInput | null {
    const errs: typeof errors = {};
    const titleClean = title.trim();
    if (!titleClean) errs.title = t('Judul wajib diisi.', 'Title is required.');
    else if (titleClean.length > 120) errs.title = t('Judul maksimal 120 karakter.', 'Title is at most 120 characters.');
    if (content.length > 5000) errs.content = t('Isi maksimal 5000 karakter.', 'Content is at most 5000 characters.');
    if (contact.length > 500) errs.contact = t('Kontak maksimal 500 karakter.', 'Contact is at most 500 characters.');
    errors = errs;
    if (Object.keys(errs).length) return null;
    return {
      title: titleClean,
      category: category || 'catatan',
      content,
      contact: contact.trim(),
      visibility: visibility === 'private' ? 'private' : 'shared'
    };
  }

  async function save() {
    if (saving) return;
    const input = validate();
    if (!input) return;
    saving = true;
    formError = '';
    try {
      if (editing) {
        const updated = await updateInfo(editing.id, input);
        items = items.map((i) => (i.id === editing!.id ? { ...i, ...updated } : i));
        toast(t('Info penting diperbarui.', 'Important info updated.'), { tone: 'success' });
      } else {
        const created = await createInfo(input);
        items = [created, ...items];
        toast(t('Info penting disimpan.', 'Important info saved.'), { tone: 'success' });
      }
      sheetOpen = false;
    } catch (e) {
      formError = errorText(e, t('Info penting tidak dapat disimpan.', 'Important info could not be saved.'));
    } finally {
      saving = false;
    }
  }

  async function copyContact(text: string) {
    const ok = await copyText(text);
    toast(ok ? t('Kontak disalin.', 'Contact copied.') : t('Tidak bisa menyalin otomatis. Salin secara manual.', 'Could not copy automatically. Please copy it manually.'), { tone: ok ? 'success' : 'warning' });
  }

  // ----------------------------------------------------------- delete

  let confirmOpen = $state(false);
  let deleting = $state<InfoItem | null>(null);

  function askDelete(it: InfoItem) {
    deleting = it;
    confirmOpen = true;
  }

  async function doDelete() {
    const target = deleting;
    if (!target) return;
    try {
      await deleteInfo(target.id);
      items = items.filter((i) => i.id !== target.id);
      toast(t('Info penting dihapus.', 'Important info deleted.'), { tone: 'success' });
    } catch (e) {
      toast(errorText(e, t('Info penting tidak dapat dihapus.', 'Important info could not be deleted.')), { tone: 'error' });
    }
  }
</script>

<svelte:head><title>{pageTitle(t('Info', 'Info'))}</title></svelte:head>

<div class="bd-page v3-page">
  <div class="v3-spread">
    <div class="v3-search" style="flex:1 1 240px;max-width:420px">
      <Icon name="search" size="sm" />
      <input class="bd-input" type="search" placeholder={t('Cari judul, isi, atau kontak…', 'Search title, content, or contact…')} aria-label={t('Cari info penting', 'Search important info')} bind:value={query} />
    </div>
    <Button variant="primary" icon="plus" onclick={openCreate}>{t('Tambah info', 'Add info')}</Button>
  </div>

  <div class="v3-seg" role="group" aria-label={t('Saring kategori info', 'Filter info categories')}>
    <button type="button" class="v3-seg__btn" aria-pressed={categoryFilter === 'all'} onclick={() => (categoryFilter = 'all')}>{t('Semua', 'All')}</button>
    {#each CATEGORIES as c (c.value)}
      <button type="button" class="v3-seg__btn" aria-pressed={categoryFilter === c.value} onclick={() => (categoryFilter = c.value)}>
        <Icon name={c.icon} size="sm" /> {c.label}
      </button>
    {/each}
  </div>

  <ModeState loading={loading} error={loadError} onretry={load} label={t('Memuat info penting…', 'Loading important info…')} />

  {#if !loading && !loadError}
    {#if items.length === 0}
      <EmptyState
        icon="lock"
        title={t('Belum ada info penting', 'No important info yet')}
        body={t('Simpan catatan, kontak darurat, nomor pelanggan, atau dokumen penting supaya mudah dicari berdua.', 'Save notes, emergency contacts, customer numbers, or important documents so you can both find them easily.')}
        actionLabel={t('Tambah info pertama', 'Add first info')}
        onaction={openCreate}
      />
    {:else if filtered.length === 0}
      <div class="v3-quiet">{t('Tidak ada info yang cocok dengan pencarian atau kategori ini.', 'No info matches this search or category.')}</div>
    {:else}
      <div class="v3-grid">
        {#each filtered as it (it.id)}
          <article class="v3-card">
            <div class="v3-sechead">
              <Badge tone="accent"><Icon name={categoryIcon(it.category)} size="sm" /> {categoryLabel(it.category)}</Badge>
              <Badge tone={it.visibility === 'private' ? 'warning' : 'success'}>
                <Icon name={it.visibility === 'private' ? 'lock' : 'users'} size="sm" />
                {it.visibility === 'private' ? t('Hanya saya', 'Only me') : t('Bersama', 'Shared')}
              </Badge>
            </div>
            <h3 class="v3-sectitle">{it.title}</h3>
            {#if it.content}
              <p class="v3-hint" style="white-space:pre-line;color:var(--color-text)">{it.content}</p>
            {/if}
            {#if it.contact}
              <div class="v3-card v3-card--soft" style="padding:var(--space-2) var(--space-3);gap:var(--space-1)">
                <span class="v3-note">{t('Kontak', 'Contact')}</span>
                <div class="v3-spread" style="flex-wrap:nowrap">
                  <span class="v3-mono" style="overflow-wrap:anywhere;font-size:var(--text-sm-size);color:var(--color-text)">{it.contact}</span>
                  <Button variant="ghost" size="sm" icon="copy" class="v3-icon-btn" aria-label={t('Salin kontak ' + it.title, 'Copy contact ' + it.title)} onclick={() => copyContact(it.contact)} />
                </div>
              </div>
            {/if}
            <div class="v3-spread">
              <div class="v3-row" style="flex-wrap:nowrap;min-width:0">
                <span class="v3-avatar" aria-hidden="true">{initialsOf(ownerName(it))}</span>
                <span class="v3-note">{ownerName(it)}{isMine(it) ? t(' (kamu)', ' (you)') : ''} · {t('diperbarui', 'updated')} {shortDate(dateOf(it.updated_at) || session.today)}</span>
              </div>
              {#if isMine(it)}
                <div class="v3-row" style="flex-wrap:nowrap">
                  <Button variant="ghost" size="sm" icon="edit" class="v3-icon-btn" aria-label={t('Ubah info ' + it.title, 'Edit ' + it.title)} onclick={() => openEdit(it)} />
                  <Button variant="ghost" size="sm" icon="trash" class="v3-icon-btn" aria-label={t('Hapus info ' + it.title, 'Delete ' + it.title)} onclick={() => askDelete(it)} />
                </div>
              {/if}
            </div>
          </article>
        {/each}
      </div>
    {/if}
    <p class="v3-note">{t('Hanya kamu yang bisa melihat info “Hanya saya”. Pasangan bisa mencari dan membaca info “Bersama”. Hanya pembuat info yang bisa mengubah atau menghapusnya.', '“Only me” info is visible only to you. “Shared” info can be searched and read by your partner. Only the creator can edit or delete info.')}</p>
  {/if}
</div>

<Sheet bind:open={sheetOpen} title={editing ? t('Ubah info penting', 'Edit important info') : t('Tambah info penting', 'Add important info')} onclose={() => { formError = ''; errors = {}; }}>
  <form class="v3-sheet-form" onsubmit={(e) => { e.preventDefault(); void save(); }}>
    {#if formError}
      <div class="bd-alert bd-alert--error" role="alert">
        <Icon name="error" class="bd-alert__icon" />
        <div class="bd-alert__body"><span>{formError}</span></div>
      </div>
    {/if}
    <Input label={t('Judul', 'Title')} bind:value={title} maxlength={120} required error={errors.title} placeholder={t('Contoh: Nomor rekening listrik', 'Example: Electricity account number')} autofocus />
    <Select label={t('Kategori', 'Category')} bind:value={category} options={categoryOptions} />
    <Textarea label={t('Isi', 'Content')} bind:value={content} rows={5} maxlength={5000} error={errors.content} placeholder={t('Detail informasi yang perlu diingat berdua', 'Details you both need to remember')} />
    <Input label={t('Kontak / nomor (opsional)', 'Contact / number (optional)')} bind:value={contact} maxlength={500} error={errors.contact} placeholder={t('Nomor telepon, email, atau nomor pelanggan', 'Phone number, email, or customer number')} />
    <Select label={t('Siapa yang bisa melihat', 'Visibility')} bind:value={visibility} options={visibilityOptions} />
    <p class="v3-note">{t('Info pribadi tidak muncul di perangkat pasangan. Kamu dan pasangan bisa membaca info bersama.', 'Private info will not appear on your partner\'s device, while shared info can be read by both of you.')}</p>  </form>

    {#snippet footer()}
      <Button variant="ghost" onclick={() => (sheetOpen = false)} disabled={saving}>{t('Batal', 'Cancel')}</Button>
      <span class="bd-spacer" style="flex:1"></span>
      <Button variant="primary" loading={saving} disabled={saving} onclick={save}>{editing ? t('Simpan perubahan', 'Save changes') : t('Simpan info', 'Save info')}</Button>
    {/snippet}
</Sheet>

<ConfirmDialog
  bind:open={confirmOpen}
  title={t('Hapus info penting?', 'Delete important info?')}
  message={deleting ? t('Info "' + deleting.title + '" akan dihapus. Info ini tidak bisa dipulihkan.', 'Info "' + deleting.title + '" will be deleted and cannot be recovered.') : ''}
  confirmLabel={t('Hapus info', 'Delete')}
  danger
  onconfirm={doDelete}
  oncancel={() => (deleting = null)}
/>
