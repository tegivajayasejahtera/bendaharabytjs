<script lang="ts">
  import Disc from './Disc.svelte';
  import { t } from '$lib/i18n/lang.svelte';

  let { value = $bindable(''), icons, colour = 'cat-0', ariaLabel = '' }: { value?: string; icons: string[]; colour?: string; ariaLabel?: string } = $props();
</script>

<div class="ip" role="group" aria-label={ariaLabel || t('Ikon', 'Icon')}>
  {#each icons as i (i)}
    <button type="button" class="ip__i" aria-pressed={value === i} aria-label={i} onclick={() => (value = i)}>
      <Disc icon={i} {colour} size="sm" />
    </button>
  {/each}
</div>

<style>
  .ip {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: var(--space-2);
    margin-top: var(--space-1);
    justify-items: start;
  }
  .ip__i {
    min-width: var(--bd-touch);
    min-height: var(--bd-touch);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: 2px solid transparent;
    border-radius: var(--radius-full);
    cursor: pointer;
    padding: 0;
  }
  .ip__i[aria-pressed='true'] {
    border-color: var(--color-accent);
  }
</style>
