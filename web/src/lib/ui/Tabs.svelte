<script lang="ts">
  import { tick } from 'svelte';
  let {
    items, value = $bindable(''), fill = false, label = 'Tab', onchange
  }: { items: { id: string; label: string }[]; value?: string; fill?: boolean; label?: string; onchange?: (id: string) => void } = $props();
  let list: HTMLElement | undefined = $state();
  let ind = $state({ x: 0, w: 0 });
  async function measure() {
    await tick();
    const el = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (el) ind = { x: el.offsetLeft, w: el.offsetWidth };
  }
  $effect(() => {
    void value;
    void items;
    measure();
  });
  function pick(id: string) {
    value = id;
    onchange?.(id);
  }
  function key(e: KeyboardEvent) {
    const i = items.findIndex((x) => x.id === value);
    if (e.key === 'ArrowRight' && i < items.length - 1) pick(items[i + 1].id);
    else if (e.key === 'ArrowLeft' && i > 0) pick(items[i - 1].id);
  }
</script>

<svelte:window onresize={measure} />
<div class="bd-tabs__list bd-tabs {fill ? 'bd-tabs--fill' : ''}" role="tablist" aria-label={label} bind:this={list} onkeydown={key} tabindex="-1">
  {#each items as it (it.id)}
    <button type="button" role="tab" class="bd-tab" aria-selected={value === it.id} tabindex={value === it.id ? 0 : -1} onclick={() => pick(it.id)}>{it.label}</button>
  {/each}
  <span class="bd-tabs__ind" style="transform:translateX({ind.x}px);width:{ind.w}px" aria-hidden="true"></span>
</div>

<style>
  .bd-tabs {
    position: relative;
    gap: var(--space-5);
    scrollbar-width: none;
  }
  .bd-tabs::-webkit-scrollbar {
    display: none;
  }
  .bd-tabs--fill {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    gap: 0;
  }
  .bd-tabs :global(.bd-tab) {
    min-height: var(--bd-touch);
    padding: 0 var(--space-1);
    border-bottom-color: transparent !important;
  }
  .bd-tabs :global(.bd-tab[aria-selected='true']) {
    color: var(--color-accent-text);
  }
  .bd-tabs__ind {
    position: absolute;
    left: 0;
    bottom: -1px;
    height: 2px;
    background: var(--color-accent);
    transition: transform var(--bd-dur-ui) var(--bd-ease-emph), width var(--bd-dur-ui) var(--bd-ease-emph);
  }
</style>
