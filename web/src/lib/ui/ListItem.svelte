<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  import Disc from './Disc.svelte';
  let {
    icon, colour = 'cat-0', lead, title, subtitle, value, href, onclick, trailing, chevron = false, class: cls = '', ...rest
  }: {
    icon?: string; colour?: string; lead?: Snippet; title: string; subtitle?: string; value?: string; href?: string; onclick?: (e: MouseEvent) => void;
    trailing?: Snippet; chevron?: boolean; class?: string; [k: string]: unknown;
  } = $props();
</script>

{#snippet inner()}
  {#if lead}{@render lead()}{:else if icon}<Disc {icon} {colour} />{/if}
  <span class="bd-item__body">
    <span class="bd-item__title">{title}</span>
    {#if subtitle}<span class="bd-item__sub">{subtitle}</span>{/if}
  </span>
  {#if value}<span class="bd-item__value">{value}</span>{/if}
  {@render trailing?.()}
  {#if chevron || href}<Icon name="chevron-right" size="sm" class="bd-item__chev" />{/if}
{/snippet}

{#if href}
  <a class="bd-item {cls}" {href} {onclick} {...rest}>{@render inner()}</a>
{:else if onclick}
  <button type="button" class="bd-item {cls}" {onclick} {...rest}>{@render inner()}</button>
{:else}
  <div class="bd-item {cls}" style="cursor:default" {...rest}>{@render inner()}</div>
{/if}
