<script lang="ts">
  import Disc from '$lib/ui/Disc.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { haptic } from '$lib/motion/haptics';
  import { limitTiles } from './preview';
  import { t } from '$lib/i18n/lang.svelte';

  export interface Tile { id: string; label: string; icon: string; colour: string }
  let {
    tiles, value = '', onpick, onmore, oncreate, shake = false, label = 'Kategori', isCategory = false
  }: { tiles: Tile[]; value?: string; onpick: (id: string) => void; onmore: () => void; oncreate?: () => void; shake?: boolean; label?: string; isCategory?: boolean } = $props();

  // Always one row of four: three most-used tiles + "Semua" (2026-12-12).
  const shown = $derived(limitTiles(tiles));
</script>

<div class="bd-cats {shake ? 'bd-shake' : ''}" role="group" aria-label={label} data-testid="category-grid">
  {#if isCategory || label === 'Kategori'}
    <div class="bd-cats__head">
      <p class="bd-caption bd-cats__hint">{t('Paling sering kamu pakai', 'Most used by you')}</p>
      {#if oncreate}
        <button type="button" class="bd-cats__new" data-testid="cat-new" onclick={() => { haptic('tick'); oncreate(); }}>
          <Icon name="plus" size="sm" />
          <span>{t('Kategori baru', 'New category')}</span>
        </button>
      {/if}
    </div>
  {/if}
  {#each shown as tile (tile.id)}
    <button type="button" class="bd-cat bd-c-{tile.colour}" aria-pressed={value === tile.id} data-testid="cat-tile" data-id={tile.id} onclick={() => { haptic('tick'); onpick(tile.id); }}>
      <Disc icon={tile.icon} colour={tile.colour} size="sm" />
      <span>{tile.label}</span>
    </button>
  {/each}
  <button type="button" class="bd-cat" data-testid="cat-more" onclick={onmore}>
    <Disc icon="more-horizontal" colour="cat-0" size="sm" />
    <span>{t('Semua', 'All')}</span>
  </button>
</div>

<style>
  /* 1fr floors at the widest tile's min-content ("Transportasi" made the third column wider and
     pushed the row onto two lines), so the four columns are minmax(0, 1fr): exactly even. */
  .bd-cats {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  /* Hint row keeps the four tiles on one line: the label stays left, creating a category is a
     quiet text button on the right (2026-12-12). */
  .bd-cats__head {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    margin-bottom: calc(var(--space-1) * -1);
  }
  .bd-cats__head .bd-cats__hint {
    margin: 0;
  }
  .bd-cats__new {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-height: var(--bd-touch);
    margin-right: calc(var(--space-2) * -1);
    padding: 0 var(--space-2);
    border: 0;
    background: none;
    color: var(--color-accent-text);
    font-size: var(--text-caption-size);
    line-height: 1.2;
    cursor: pointer;
  }
  /* One line per label keeps the four tiles the same height and never widens a column
     (the global style allows two lines, which wrapped the row) (2026-12-12). */
  .bd-cat > span:last-child {
    display: block;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
