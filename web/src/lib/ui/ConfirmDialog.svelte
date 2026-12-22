<script lang="ts">
  import Sheet from './Sheet.svelte';
  import Button from './Button.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  let {
    open = $bindable(false), title, message, confirmLabel = '', cancelLabel = '', danger = false, onconfirm, oncancel
  }: { open?: boolean; title: string; message?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean; onconfirm: () => void | Promise<void>; oncancel?: () => void } = $props();
  let busy = $state(false);
  async function go() {
    busy = true;
    try {
      await onconfirm();
    } finally {
      busy = false;
      open = false;
    }
  }
</script>

<Sheet bind:open {title} onclose={oncancel}>
  {#if message}<p class="bd-muted">{message}</p>{/if}
  {#snippet footer()}
    <Button variant="ghost" onclick={() => { open = false; oncancel?.(); }}>{cancelLabel || t('Batal', 'Cancel')}</Button>
    <span class="bd-spacer"></span>
    <Button variant={danger ? 'danger' : 'primary'} loading={busy} onclick={go}>{confirmLabel || t('Lanjutkan', 'Yes')}</Button>
  {/snippet}
</Sheet>
