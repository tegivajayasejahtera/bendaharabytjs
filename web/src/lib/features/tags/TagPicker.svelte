<script lang="ts">
  import Icon from '$lib/ui/Icon.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { ensureTag, TAG_MAX_LEN } from '$lib/actions/tag';
  import { foldText } from '$lib/i18n/format';
  import { haptic } from '$lib/motion/haptics';
  import { t } from '$lib/i18n/lang.svelte';

  const MAX = 10;
  let { value = $bindable([]) }: { value?: string[] } = $props();
  let text = $state('');
  let error = $state('');

  const selected = $derived(value.map((id) => ledger.get('tags', id)).filter((t) => !!t));
  const usage = $derived.by(() => {
    const m = new Map<string, number>();
    for (const t of ledger.transactions) for (const id of t.tag_ids) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  });
  const suggestions = $derived.by(() => {
    const q = foldText(text.trim().replace(/^#/, ''));
    return ledger.tags
      .filter((t) => !value.includes(t.id) && (!q || foldText(t.name).includes(q)))
      .sort((a, b) => (usage.get(b.id) ?? 0) - (usage.get(a.id) ?? 0))
      .slice(0, 8);
  });
  const canCreate = $derived(text.trim().replace(/^#/, '').length > 0 && !ledger.tags.some((t) => foldText(t.name) === foldText(text.trim().replace(/^#/, ''))));

  function add(id: string) {
    error = '';
    if (value.length >= MAX) {
      error = t('Maksimal 10 tag per transaksi.', 'At most 10 tags per transaction.');
      haptic('error');
      return;
    }
    if (!value.includes(id)) value = [...value, id];
    text = '';
    haptic('tick');
  }
  function remove(id: string) {
    value = value.filter((x) => x !== id);
    error = '';
  }
  async function create() {
    const name = text.trim().replace(/^#/, '');
    if (!name) return;
    const tag = await ensureTag(name);
    add(tag.id);
  }
  async function onkey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      const exact = ledger.tags.find((t) => foldText(t.name) === foldText(text.trim().replace(/^#/, '')));
      if (exact) add(exact.id);
      else if (text.trim()) await create();
    } else if (e.key === 'Backspace' && !text && value.length) remove(value[value.length - 1]);
  }
</script>

<div class="tp">
  <span class="bd-label">{t('Tag', 'Tags')}</span>
  <div class="tp__sel">
    {#each selected as tag (tag!.id)}
      <button type="button" class="bd-chip" aria-pressed="true" aria-label={t('Lepas tag ' + tag!.name + ' dari transaksi', 'Remove tag ' + tag!.name)} onclick={() => remove(tag!.id)}>#{tag!.name}<Icon name="close" size="sm" /></button>
    {/each}
  </div>
  <input class="bd-input" bind:value={text} onkeydown={onkey} maxlength={TAG_MAX_LEN} placeholder={t('Ketik tag, lalu tekan Enter', 'Type a tag, then Enter')} aria-label={t('Tambah tag', 'Add tag')} autocomplete="off" enterkeyhint="done" />
  {#if error}<span class="bd-error" role="alert">{error}</span>{/if}
  <div class="tp__sug">
    {#each suggestions as t (t.id)}<button type="button" class="bd-chip" onclick={() => add(t.id)}>#{t.name}</button>{/each}
    {#if canCreate}<button type="button" class="bd-chip" onclick={create}><Icon name="plus" size="sm" />{t('Buat tag "' + text.trim().replace(/^#/, '') + '"', 'Create tag "' + text.trim().replace(/^#/, '') + '"')}</button>{/if}
  </div>
</div>

<style>
  .tp {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .tp__sel,
  .tp__sug {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .tp__sel:empty,
  .tp__sug:empty {
    display: none;
  }
</style>
