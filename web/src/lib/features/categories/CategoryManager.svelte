<script lang="ts">
  import Tabs from '$lib/ui/Tabs.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import CategoryForm from './CategoryForm.svelte';
  import { repo } from '$lib/db/repo';
  import { ledger } from '$lib/stores/ledger.svelte';
  import type { Category, CategoryKind } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let kind = $state<CategoryKind>('expense');
  let formOpen = $state(false);
  let editId = $state<string | null>(null);
  let parentId = $state<string | null>(null);

  const tops = $derived(ledger.categories.filter((c) => c.kind === kind && !c.parent_id));
  const kids = (id: string) => ledger.categories.filter((c) => c.parent_id === id);

  function add(parent: string | null = null) {
    editId = null;
    parentId = parent;
    formOpen = true;
  }
  function edit(id: string) {
    editId = id;
    parentId = null;
    formOpen = true;
  }
  async function move(list: Category[], i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    const a = list[i];
    const b = list[j];
    const sa = a.sort === b.sort ? a.sort + dir : a.sort;
    await repo.batch([
      { entity: 'categories', id: a.id, data: { sort: b.sort === a.sort ? b.sort + dir : b.sort } },
      { entity: 'categories', id: b.id, data: { sort: sa === b.sort ? a.sort : sa } }
    ]);
  }
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <Tabs items={[{ id: 'expense', label: t('Pengeluaran', 'Expenses') }, { id: 'income', label: t('Pemasukan', 'Income') }]} bind:value={kind as string} fill label={t('Jenis kategori', 'Category type')} />
  <div class="bd-row"><Button variant="primary" icon="plus" onclick={() => add(null)} data-testid="add-category">{t('Tambah kategori', 'Add category')}</Button></div>
  {#if !tops.length}
    <EmptyState icon="tag" title={t('Belum ada kategori', 'No categories yet')} body={t('Tambahkan kategori supaya transaksi bisa dikelompokkan.', 'Add categories so transactions can be grouped.')} actionLabel={t('Tambah kategori', 'Add category')} onaction={() => add(null)} />
  {:else}
    <div class="bd-card" data-testid="category-list">
      {#each tops as c, i (c.id)}
        <div class="line" class:off={c.archived}>
          <button type="button" class="bd-item" style="flex:1" onclick={() => edit(c.id)}>
            <Disc icon={c.icon} colour={c.colour} />
            <span class="bd-item__body"><span class="bd-item__title">{c.name}</span></span>
            {#if c.archived}<Badge>{t('Tersembunyi', 'Hidden')}</Badge>{/if}
          </button>
          <button type="button" class="bd-btn bd-btn--ghost bd-btn--icon bd-btn--sm" aria-label={t('Naikkan ' + c.name, 'Move ' + c.name + ' up')} disabled={i === 0} onclick={() => move(tops, i, -1)}><Icon name="arrow-up" size="sm" /></button>
          <button type="button" class="bd-btn bd-btn--ghost bd-btn--icon bd-btn--sm" aria-label={t('Turunkan ' + c.name, 'Move ' + c.name + ' down')} disabled={i === tops.length - 1} onclick={() => move(tops, i, 1)}><Icon name="arrow-down" size="sm" /></button>
        </div>
        {#each kids(c.id) as s (s.id)}
          <div class="line" class:off={s.archived}>
            <button type="button" class="bd-item" style="flex:1;padding-left:calc(var(--space-4) + 28px)" onclick={() => edit(s.id)}>
              <Disc icon={s.icon} colour={s.colour} size="sm" />
              <span class="bd-item__body"><span class="bd-item__title">{s.name}</span></span>
              {#if s.archived}<Badge>{t('Tersembunyi', 'Hidden')}</Badge>{/if}
            </button>
          </div>
        {/each}
        <div class="line">
          <button type="button" class="bd-item" style="padding-left:calc(var(--space-4) + 28px);color:var(--color-accent-text)" onclick={() => add(c.id)}>
            <Icon name="plus" size="sm" /><span class="bd-item__body"><span class="bd-item__sub" style="color:inherit">{t('Tambah subkategori', 'Add subcategory')}</span></span>
          </button>
        </div>
      {/each}
    </div>
  {/if}
</div>
<CategoryForm bind:open={formOpen} categoryId={editId} {kind} {parentId} />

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
  .off {
    opacity: 0.6;
  }
</style>
