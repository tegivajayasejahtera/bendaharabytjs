<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { foldText } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  export interface PickItem { id: string; label: string; sub?: string; icon?: string; colour?: string; depth?: number }
  let {
    open = $bindable(false), title, items, value = '', onpick, search = false, empty = '',
    actionLabel = '', onaction
  }: { open?: boolean; title: string; items: PickItem[]; value?: string; onpick: (id: string) => void; search?: boolean; empty?: string; actionLabel?: string; onaction?: () => void } = $props();
  let q = $state('');
  $effect(() => {
    if (!open) q = '';
  });
  const shown = $derived(q.trim() ? items.filter((i) => foldText(i.label + ' ' + (i.sub ?? '')).includes(foldText(q.trim()))) : items);
</script>

<Sheet bind:open {title}>
  {#if search}
    <div class="bd-input-group" style="margin-bottom:var(--space-3)">
      <Icon name="search" size="sm" />
      <input class="bd-input" type="search" placeholder={t('Cari', 'Search')} bind:value={q} aria-label={t('Cari', 'Search')} />
    </div>
  {/if}
  {#if actionLabel && onaction}
    <div class="bd-card" style="margin-bottom:var(--space-3)">
      <button type="button" class="bd-item bd-item--action" data-testid="pick-action" onclick={() => { open = false; onaction(); }}>
        <Disc icon="plus" colour="cat-0" size="md" />
        <span class="bd-item__body"><span class="bd-item__title">{actionLabel}</span></span>
      </button>
    </div>
  {/if}
  <div class="bd-card" role="listbox" aria-label={title}>
    {#each shown as it (it.id)}
      <button type="button" class="bd-item" role="option" aria-selected={value === it.id} style="padding-left:calc(var(--space-4) + {(it.depth ?? 0) * 24}px)" onclick={() => { onpick(it.id); open = false; }}>
        {#if it.icon}<Disc icon={it.icon} colour={it.colour ?? 'cat-0'} size={it.depth ? 'sm' : 'md'} />{/if}
        <span class="bd-item__body">
          <span class="bd-item__title">{it.label}</span>
          {#if it.sub}<span class="bd-item__sub">{it.sub}</span>{/if}
        </span>
        {#if value === it.id}<Icon name="check" size="sm" class="bd-item__chev" />{/if}
      </button>
    {:else}
      <p class="bd-muted" style="padding:var(--space-4)">{empty || t('Tidak ada pilihan.', 'No options.')}</p>
    {/each}
  </div>
</Sheet>
