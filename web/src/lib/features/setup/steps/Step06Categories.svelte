<script lang="ts">
  import Switch from '$lib/ui/Switch.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Sheet from '$lib/ui/Sheet.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import Tabs from '$lib/ui/Tabs.svelte';
  import ColourPicker from '$lib/ui/ColourPicker.svelte';
  import { PICKER_ICONS } from '$lib/ui/icons/registry';
  import { repo } from '$lib/db/repo';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { uuidv7 } from '$domain/uuid.js';
  import { DEFAULT_CATEGORIES } from '$domain/seed-categories.js';
  import type { CategoryKind } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  interface Row { id: string; name: string; icon: string; colour: string; archived: boolean; parent_id: string | null; kind: CategoryKind; sort: number; isNew: boolean; system_key: string | null; deleted?: boolean }
  let { data = $bindable() }: { data?: { rows: Row[] } } = $props();
  const load = (): Row[] =>
    ledger.categories.map((c) => ({ id: c.id, name: c.name, icon: c.icon, colour: c.colour, archived: !!c.archived, parent_id: c.parent_id, kind: c.kind, sort: c.sort, isNew: false, system_key: c.system_key }));
  if (!data) data = { rows: load() };
  let kind = $state<CategoryKind>('expense');
  let edit = $state<Row | null>(null);
  let editOpen = $state(false);
  let error = $state('');

  const tops = $derived(data!.rows.filter((r) => r.kind === kind && !r.parent_id && !r.deleted));
  const kids = (id: string) => data!.rows.filter((r) => r.parent_id === id && !r.deleted);

  function addSub(parent: Row) {
    const r: Row = { id: uuidv7(), name: '', icon: parent.icon, colour: parent.colour, archived: false, parent_id: parent.id, kind: parent.kind, sort: 9999, isNew: true, system_key: null };
    data!.rows.push(r);
    edit = data!.rows[data!.rows.length - 1];
    editOpen = true;
  }
  function addTop() {
    const r: Row = { id: uuidv7(), name: '', icon: 'circle-ellipsis', colour: 'cat-3', archived: false, parent_id: null, kind, sort: 9999, isNew: true, system_key: null };
    data!.rows.push(r);
    edit = data!.rows[data!.rows.length - 1];
    editOpen = true;
  }
  function restoreDefaults() {
    for (const d of DEFAULT_CATEGORIES) {
      const parent = data!.rows.find((r) => !r.deleted && ((d.system_key && r.system_key === d.system_key) || (!r.parent_id && r.kind === d.kind && r.name === d.name)));
      let pid: string;
      if (parent) {
        parent.name = d.name; parent.icon = d.icon; parent.colour = d.colour; parent.archived = false;
        pid = parent.id;
      } else {
        pid = uuidv7();
        data!.rows.push({ id: pid, name: d.name, icon: d.icon, colour: d.colour, archived: false, parent_id: null, kind: d.kind, sort: 9999, isNew: true, system_key: d.system_key ?? null });
      }
      for (const cn of d.children) {
        const child = data!.rows.find((r) => r.parent_id === pid && r.name === cn && !r.deleted);
        if (child) {
          child.icon = d.icon; child.colour = d.colour; child.archived = false;
        } else data!.rows.push({ id: uuidv7(), name: cn, icon: d.icon, colour: d.colour, archived: false, parent_id: pid, kind: d.kind, sort: 9999, isNew: true, system_key: null });
      }
    }
  }
  function discardEmpty() {
    if (edit && edit.isNew && !edit.name.trim()) data!.rows = data!.rows.filter((r) => r !== edit);
  }

  export function validate(): string | null {
    error = '';
    const active = (k: CategoryKind) => data!.rows.some((r) => r.kind === k && !r.parent_id && !r.archived && !r.deleted);
    if (!active('expense')) return (error = t('Aktifkan minimal satu kategori pengeluaran.', 'Keep at least one expense category active.'));
    if (!active('income')) return (error = t('Aktifkan minimal satu kategori pemasukan.', 'Keep at least one income category active.'));
    if (data!.rows.some((r) => !r.deleted && !r.name.trim())) return (error = t('Nama kategori tidak boleh kosong.', 'Category names cannot be empty.'));
    return null;
  }
  export async function commit() {
    const ops: Parameters<typeof repo.batch>[0] = [];
    let sort = 0;
    for (const top of data!.rows.filter((r) => !r.parent_id && !r.deleted)) {
      ops.push({ entity: 'categories', id: top.id, data: { name: top.name.trim(), icon: top.icon, colour: top.colour, archived: top.archived ? 1 : 0, kind: top.kind, parent_id: null, sort: top.isNew ? (sort += 10) + 1000 : top.sort } });
      for (const c of data!.rows.filter((r) => r.parent_id === top.id && !r.deleted)) {
        ops.push({ entity: 'categories', id: c.id, data: { name: c.name.trim(), icon: c.icon, colour: c.colour, archived: c.archived ? 1 : 0, kind: c.kind, parent_id: top.id, sort: c.isNew ? (sort += 10) + 1000 : c.sort } });
      }
    }
    const goneTops = data!.rows.filter((r) => r.deleted && !r.isNew);
    for (const g of goneTops) {
      for (const c of data!.rows.filter((r) => r.parent_id === g.id && !r.isNew)) ops.push({ entity: 'categories', id: c.id, delete: true });
      ops.push({ entity: 'categories', id: g.id, delete: true });
    }
    await repo.batch(ops);
    data!.rows = load();
  }
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <p class="bd-muted">{t('Kategori bawaan sudah tersedia. Nonaktifkan kategori yang tidak dipakai. Ubah nama jika perlu. Tambahkan kategori sendiri jika perlu.', 'A default list is ready. Turn off what you do not use, rename, or add your own.')}</p>
  <Tabs items={[{ id: 'expense', label: t('Pengeluaran', 'Expenses') }, { id: 'income', label: t('Pemasukan', 'Income') }]} bind:value={kind as string} fill label={t('Jenis kategori', 'Category type')} />
  <div class="bd-card" data-testid="wizard-categories">
    {#each tops as c (c.id)}
      <div class="line">
        <button type="button" class="bd-item" style="flex:1" onclick={() => { edit = c; editOpen = true; }}>
          <Disc icon={c.icon} colour={c.colour} />
          <span class="bd-item__body"><span class="bd-item__title">{c.name || t('Tanpa nama', 'Unnamed')}</span></span>
        </button>
        <div style="padding-right:var(--space-3)">
          <Switch checked={!c.archived} label={c.name} hideLabel onchange={(e) => (c.archived = !(e.currentTarget as HTMLInputElement).checked)} disabled={!!c.system_key} />
        </div>
      </div>
      {#each kids(c.id) as s (s.id)}
        <div class="line">
          <button type="button" class="bd-item" style="flex:1;padding-left:calc(var(--space-4) + 28px)" onclick={() => { edit = s; editOpen = true; }}>
            <Disc icon={s.icon} colour={s.colour} size="sm" /><span class="bd-item__body"><span class="bd-item__title">{s.name || t('Tanpa nama', 'Unnamed')}</span></span>
          </button>
          <div style="padding-right:var(--space-3)"><Switch checked={!s.archived} label={s.name} hideLabel onchange={(e) => (s.archived = !(e.currentTarget as HTMLInputElement).checked)} /></div>
        </div>
      {/each}
      <div class="line"><button type="button" class="bd-item" style="padding-left:calc(var(--space-4) + 28px);color:var(--color-accent-text)" onclick={() => addSub(c)}><Icon name="plus" size="sm" /><span class="bd-item__sub" style="color:inherit">{t('Tambah subkategori', 'Add subcategory')}</span></button></div>
    {/each}
  </div>
  {#if error}<div class="bd-error" role="alert" data-testid="step-error">{error}</div>{/if}
  <div class="bd-row" style="flex-wrap:wrap;gap:var(--space-2)">
    <Button variant="secondary" icon="plus" onclick={addTop}>{t('Tambah kategori', 'Add category')}</Button>
    <Button variant="ghost" onclick={restoreDefaults}>{t('Pulihkan kategori bawaan', 'Restore defaults')}</Button>
  </div>
</div>

<Sheet bind:open={editOpen} title={t('Ubah kategori', 'Edit category')} onclose={discardEmpty}>
  <!-- The footer snippet has to be a direct child of Sheet; inside {#if} it is not passed as the footer prop. -->
  {#snippet footer()}<Button variant="primary" block onclick={() => { if (!edit?.name.trim()) return; editOpen = false; }}>{t('Selesai', 'Done')}</Button>{/snippet}
  {#if edit}
    <div class="bd-page" style="gap:var(--space-4)">
      <Input label={t('Nama', 'Name')} bind:value={edit.name} maxlength={60} />
      <div class="bd-field">
        <span class="bd-label">{t('Ikon', 'Icon')}</span>
        <div class="bd-chips" style="flex-wrap:wrap">
          {#each PICKER_ICONS as i (i)}<button type="button" class="bd-chip" aria-pressed={edit.icon === i} aria-label={i} onclick={() => (edit!.icon = i)} style="padding:0 var(--space-2)"><Icon name={i} size="sm" /></button>{/each}
        </div>
      </div>
      <div class="bd-field">
        <span class="bd-label">{t('Warna', 'Colour')}</span>
        <ColourPicker value={edit.colour} onpick={(c) => (edit!.colour = c)} />
      </div>
      {#if !edit.system_key}<Button variant="ghost" class="danger-text" icon="trash" onclick={() => { edit!.deleted = true; editOpen = false; }}>{t('Hapus kategori', 'Delete category')}</Button>{/if}
    </div>
  {/if}
</Sheet>

<style>
  .line {
    display: flex;
    align-items: center;
    border-top: var(--border-width) solid var(--color-border);
  }
  .line:first-child {
    border-top: 0;
  }
  .line .bd-item {
    border-top: 0;
  }
  :global(.danger-text) {
    color: var(--color-error-text);
  }
</style>
