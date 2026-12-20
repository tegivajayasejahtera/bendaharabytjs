<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  let {
    variant = 'secondary', size = 'md', block = false, icon, loading = false, disabled = false, type = 'button', href,
    onclick, children, class: cls = '', ...rest
  }: {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
    size?: 'sm' | 'md' | 'lg';
    block?: boolean;
    icon?: string;
    loading?: boolean;
    disabled?: boolean;
    type?: 'button' | 'submit';
    href?: string;
    onclick?: (e: MouseEvent) => void;
    children?: Snippet;
    class?: string;
    [k: string]: unknown;
  } = $props();
  const classes = $derived(
    'bd-btn bd-btn--' + variant + (size !== 'md' ? ' bd-btn--' + size : '') + (block ? ' bd-btn--block' : '') + ' ' + cls
  );
</script>

{#if href && !disabled}
  <a {href} class={classes} {onclick} {...rest}>
    {#if icon}<Icon name={icon} size="sm" />{/if}
    {@render children?.()}
  </a>
{:else}
  <button {type} class={classes} disabled={disabled || loading} aria-busy={loading ? 'true' : undefined} {onclick} {...rest}>
    <span class="bd-spinner" aria-hidden="true"></span>
    {#if icon && !loading}<Icon name={icon} size="sm" />{/if}
    {@render children?.()}
  </button>
{/if}
