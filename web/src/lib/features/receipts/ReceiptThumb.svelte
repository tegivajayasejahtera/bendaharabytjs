<script lang="ts">
  import Icon from '$lib/ui/Icon.svelte';
  import { receiptSrc } from '$lib/actions/receipt';
  import type { Receipt } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let { receipt, onopen }: { receipt: Receipt; onopen: () => void } = $props();
  let src = $state('');
  let failed = $state(false);

  $effect(() => {
    const r = receipt;
    let alive = true;
    let revoke: (() => void) | undefined;
    failed = false;
    receiptSrc(r).then((s) => {
      if (!alive) return s.revoke();
      src = s.url;
      revoke = s.revoke;
    });
    return () => {
      alive = false;
      revoke?.();
    };
  });
</script>

<button type="button" class="th" onclick={onopen} aria-label={t('Lihat foto struk', 'View receipt photo') + (receipt._local ? t(' (pengiriman tertunda)', ' (not sent yet)') : '')}>
  {#if src && !failed}
    <img {src} alt={t('Foto struk', 'Receipt photo')} onerror={() => (failed = true)} />
  {:else}
    <Icon name="image" />
  {/if}
  {#if receipt._local}<span class="th__badge">{t('Pengiriman tertunda', 'Not sent yet')}</span>{/if}
</button>

<style>
  .th {
    position: relative;
    width: 64px;
    height: 64px;
    flex: none;
    padding: 0;
    overflow: hidden;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--color-surface-sunken);
    color: var(--color-text-subtle);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .th img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .th__badge {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 1px 2px;
    background: var(--color-warning);
    color: var(--color-text-inverse);
    font-size: 10px;
    line-height: 1.2;
    text-align: center;
  }
</style>
