<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import ColourPicker from '$lib/ui/ColourPicker.svelte';
  import DraftBanner from '$lib/features/drafts/DraftBanner.svelte';
  import { clearDraft } from '$lib/features/drafts/drafts';
  import { persistDraft, resumeDraft, type FormSnapshot } from '$lib/features/drafts/snapshot';
  import { base } from '$app/paths';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { tagStats, renameTag, recolourTag, deleteTag, ensureTag } from '$lib/actions/tag';
  import { formatCompact } from '$lib/i18n/format';
  import type { Tag } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  const stats = $derived(ledger.rev >= 0 ? tagStats() : []);
  let sel = $state<Tag | null>(null);
  let open = $state(false);
  let name = $state('');
  let error = $state('');
  let confirmDel = $state(false);
  let adding = $state(false);
  let newName = $state('');
  let newErr = $state('');

  // Draft (feedback 11): only the "Tambah tag" sheet keeps state worth resuming — the rename
  // sheet writes through on change, so a reload already shows the saved name.
  const draftName = 'tag:baru';
  let baseline: FormSnapshot = {};
  let hydrated = $state(false);
  let restored = $state(false);
  let wasOpen = false;
  let loadToken = 0;

  function snapshot(): FormSnapshot {
    return { newName };
  }

  function reset() {
    newName = '';
    newErr = '';
    baseline = snapshot();
  }

  function applyDraft(d: FormSnapshot) {
    const s = { ...baseline, ...d };
    newName = String(s.newName ?? '');
  }

  function startNew() {
    reset();
    restored = false;
    hydrated = true;
    clearDraft(draftName);
  }

  $effect(() => {
    if (adding) {
      if (wasOpen) return;
      wasOpen = true;
      hydrated = false;
      restored = false;
      reset();
      const token = ++loadToken;
      void resumeDraft<FormSnapshot>(draftName, baseline).then((d) => {
        if (token !== loadToken || !adding) return;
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
    if (!hydrated || !adding) return;
    persistDraft(draftName, snapshot(), baseline);
  });

  function pick(tag: Tag) {
    sel = tag;
    name = tag.name;
    error = '';
    open = true;
  }
  async function rename() {
    if (!sel) return;
    if (name.trim() === sel.name) return;
    const e = await renameTag(sel, name);
    error = e ?? '';
    if (!e) sel = ledger.get('tags', sel.id) ?? sel;
  }
  async function create() {
    const n = newName.trim().replace(/^#/, '');
    if (!n) {
      newErr = t('Nama tag wajib diisi.', 'Tag name is required.');
      return;
    }
    await ensureTag(n);
    clearDraft(draftName);
    newName = '';
    newErr = '';
    adding = false;
  }
  const live = $derived(sel ? (ledger.get('tags', sel.id) ?? sel) : null);
</script>

{#if stats.length === 0}
  <EmptyState icon="tag" title={t('Belum ada tag', 'No tags yet')} body={t('Kelompokkan transaksi dengan tag. Saat mencatat transaksi, tambahkan tag seperti liburan atau renovasi.', 'Add tags while recording a transaction, for example holiday or renovation.')} actionLabel={t('Tambah tag', 'Add tag')} onaction={() => (adding = true)} />
{:else}
  <div class="bd-page">
    <div class="bd-card" data-testid="tag-list">
      {#each stats as s (s.tag.id)}
        <div class="bd-item tm__row">
          <button type="button" class="tm__main" onclick={() => pick(s.tag)}>
            <Disc icon="tag" colour={s.tag.colour} />
            <span class="bd-item__body">
              <span class="bd-item__title">#{s.tag.name}</span>
              <span class="bd-item__sub bd-num">{t(s.count + ' transaksi', s.count + (s.count === 1 ? ' transaction' : ' transactions'))} · {t('pengeluaran ', 'spent ')}{formatCompact(s.total)}</span>
            </span>
          </button>
          <a class="tm__find" href="{base}/cari?q=%23{encodeURIComponent(s.tag.name)}" aria-label={t('Cari transaksi dengan tag ' + s.tag.name, 'Search transactions tagged ' + s.tag.name)}>{t('Cari', 'Search')}</a>
        </div>
      {/each}
    </div>
    <Button icon="plus" onclick={() => (adding = true)}>{t('Tambah tag', 'Add tag')}</Button>
  </div>
{/if}

<Sheet bind:open title={t('Ubah tag', 'Edit tag')}>
  {#if live}
    <div class="tm">
      <Input bind:value={name} label={t('Nama', 'Name')} maxlength={30} {error} onchange={rename} />
      <div>
        <span class="bd-label">{t('Warna', 'Colour')}</span>
        <ColourPicker value={live.colour} onpick={(c) => recolourTag(live, c)} />
      </div>
    </div>
  {/if}
  {#snippet footer()}
    <Button variant="danger" onclick={() => (confirmDel = true)}>{t('Hapus', 'Delete')}</Button>
    <span class="bd-spacer"></span>
    <Button variant="primary" onclick={async () => { await rename(); if (!error) open = false; }}>{t('Selesai', 'Done')}</Button>
  {/snippet}
</Sheet>

<Sheet bind:open={adding} title={t('Tambah tag', 'Add tag')}>
  {#if restored}<DraftBanner onrestart={startNew} />{/if}
  <Input bind:value={newName} label={t('Nama tag', 'Tag name')} maxlength={30} error={newErr} placeholder={t('liburan', 'holiday')} />
  {#snippet footer()}
    <span class="bd-spacer"></span>
    <Button variant="primary" onclick={create}>{t('Simpan', 'Save')}</Button>
  {/snippet}
</Sheet>

<ConfirmDialog bind:open={confirmDel} title={t('Hapus tag?', 'Delete tag?')} message={t('Bendahara akan melepas tag ' + (sel?.name ?? '') + ' dari semua transaksi.', 'Tag ' + (sel?.name ?? '') + ' is removed from all transactions.')} confirmLabel={t('Hapus tag', 'Delete')} danger onconfirm={async () => { if (sel) await deleteTag(sel); open = false; }} />

<style>
  .tm {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .tm__row {
    padding: 0 var(--space-2) 0 0;
  }
  .tm__main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: var(--bd-row-min);
    padding: var(--space-2) 0 var(--space-2) var(--space-4);
    background: none;
    border: 0;
    text-align: left;
    cursor: pointer;
    color: inherit;
  }
  .tm__find {
    min-height: var(--bd-touch);
    display: inline-flex;
    align-items: center;
    min-width: var(--bd-touch);
    justify-content: center;
    padding: 0 var(--space-2);
    color: var(--color-accent-text);
    font-size: var(--text-sm-size);
  }
</style>
