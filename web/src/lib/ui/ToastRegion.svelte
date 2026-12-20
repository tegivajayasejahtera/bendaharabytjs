<script lang="ts">
  import { ui } from '$lib/stores/ui.svelte';
  import { page } from '$app/state';
  import { t } from '$lib/i18n/lang.svelte';
  const noTabbar = $derived(page.url.pathname.endsWith('/setup'));
</script>

<div class="bd-toasts {noTabbar ? 'bd-toasts--high' : ''}" aria-live="polite" role="region" aria-label={t('Pemberitahuan', 'Notifications')}>
  {#each ui.toasts as toast (toast.id)}
    <div class="bd-toast bd-toast--{toast.tone}" role={toast.tone === 'error' ? 'alert' : 'status'}>
      <span class="bd-toast__msg">{toast.msg}</span>
      {#if toast.action}
        <button type="button" class="bd-toast__action" onclick={() => { toast.action?.run(); ui.dismissToast(toast.id); }}>{toast.action.label}</button>
      {/if}
    </div>
  {/each}
</div>
