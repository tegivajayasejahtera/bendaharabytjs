<script lang="ts">
  import Icon from './Icon.svelte';
  import { COLOURS, COLOUR_NAMES } from '$lib/i18n/strings';
  import { t } from '$lib/i18n/lang.svelte';
  const COLOUR_NAMES_EN: Record<string, string> = {
    'cat-0': 'Grey', 'cat-1': 'Orange', 'cat-2': 'Green', 'cat-3': 'Blue', 'cat-4': 'Yellow', 'cat-5': 'Purple',
    'cat-6': 'Red', 'cat-7': 'Teal', 'cat-8': 'Pink', 'cat-9': 'Light green', 'cat-10': 'Brown', 'cat-11': 'Dark blue'
  };

  // One shared palette for every colour picker: at most 12 common colours (SPEC section 10.3).
  let { value = $bindable(''), ariaLabel = '', onpick }: { value?: string; ariaLabel?: string; onpick?: (colour: string) => void } = $props();

  function pick(colour: string) {
    value = colour;
    onpick?.(colour);
  }
</script>

<div class="cp" role="group" aria-label={ariaLabel || t('Warna', 'Colour')}>
  {#each COLOURS as c (c)}
    <button type="button" class="bd-swatch bd-c-{c}" aria-pressed={value === c} aria-label={t(COLOUR_NAMES[c], COLOUR_NAMES_EN[c] ?? COLOUR_NAMES[c])} onclick={() => pick(c)}>
      {#if value === c}<Icon name="check" size="sm" />{/if}
    </button>
  {/each}
</div>

<style>
  .cp {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: var(--space-2);
    margin-top: var(--space-1);
    justify-items: start;
  }
</style>
