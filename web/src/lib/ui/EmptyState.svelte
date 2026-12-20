<script lang="ts">
  import Icon from './Icon.svelte';
  import Button from './Button.svelte';
  let {
    icon = 'document', title, body, actionLabel, onaction, href
  }: { icon?: string; title: string; body?: string; actionLabel?: string; onaction?: () => void; href?: string } = $props();
</script>

<div class="bd-empty">
  <Icon name={icon} size="lg" class="bd-empty__icon" />
  <h3 class="bd-empty__title">{title}</h3>
  {#if body}<p>{body}</p>{/if}
  {#if actionLabel}<Button variant="primary" onclick={onaction} {href}>{actionLabel}</Button>{/if}
</div>
