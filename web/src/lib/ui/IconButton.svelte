<script lang="ts">
  import Icon from './Icon.svelte';
  let {
    icon, label, variant = 'ghost', href, onclick, disabled = false, class: cls = '', ...rest
  }: {
    icon: string; label: string; variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; href?: string;
    onclick?: (e: MouseEvent) => void; disabled?: boolean; class?: string; [k: string]: unknown;
  } = $props();
  const classes = $derived('bd-btn bd-btn--icon bd-btn--' + variant + ' ' + cls);
</script>

{#if href && !disabled}
  <a {href} class={classes} aria-label={label} title={label} {onclick} {...rest}><Icon name={icon} /></a>
{:else}
  <button type="button" class={classes} aria-label={label} title={label} {disabled} {onclick} {...rest}><Icon name={icon} /></button>
{/if}
