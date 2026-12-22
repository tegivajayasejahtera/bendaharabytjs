<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import { page } from '$app/state';
  import Statement from '$lib/features/accounts/Statement.svelte';
  import MonthSwitcher from '$lib/ui/MonthSwitcher.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { t } from '$lib/i18n/lang.svelte';
</script>

<svelte:head><title>{pageTitle(t('Detail dompet', 'Account details'))}</title></svelte:head>

<!-- The period control belongs to the page, not the top bar (2026-12-12). -->
<div class="ak-page">
  <MonthSwitcher variant="caption" value={ui.month} onchange={(m) => ui.setMonth(m)} />
  {#key page.params.id}<Statement id={page.params.id ?? ''} />{/key}
</div>

<style>
  /* The caption picker sits at the top of the statement page; the hero adds its own spacing. */
  .ak-page {
    display: flex;
    flex-direction: column;
  }
</style>
