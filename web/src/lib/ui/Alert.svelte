<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  let {
    tone = 'info', title, children, action, onclose, class: cls = ''
  }: { tone?: 'info' | 'success' | 'warning' | 'error'; title?: string; children?: Snippet; action?: Snippet; onclose?: () => void; class?: string } = $props();
  const icon = $derived(tone === 'info' ? 'info' : tone === 'success' ? 'success' : tone === 'warning' ? 'warning' : 'error');
</script>

<div class="bd-alert bd-alert--{tone} {cls}" role={tone === 'error' ? 'alert' : 'status'}>
  <Icon name={icon} class="bd-alert__icon" />
  <div class="bd-alert__body" style="flex:1;min-width:0">
    {#if title}<span class="bd-alert__title">{title}</span>{/if}
    <span>{@render children?.()}</span>
    {#if action}<div class="bd-row" style="margin-top:var(--space-1);gap:var(--space-2);flex-wrap:wrap">{@render action()}</div>{/if}
  </div>
  {#if onclose}
    <button type="button" class="bd-btn bd-btn--ghost bd-btn--icon bd-btn--sm" aria-label={t('Tutup', 'Close')} onclick={onclose}><Icon name="close" size="sm" /></button>
  {/if}
</div>
