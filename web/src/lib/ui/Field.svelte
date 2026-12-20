<script lang="ts">
  import type { Snippet } from 'svelte';
  let { label, help, error, required = false, id, children }: { label?: string; help?: string; error?: string; required?: boolean; id?: string; children: Snippet } = $props();
</script>

<div class="bd-field">
  {#if label}<label class="bd-label" for={id}>{label}{#if required}<span class="bd-required" aria-hidden="true">*</span>{/if}</label>{/if}
  {@render children()}
  {#if error}<span class="bd-error" role="alert" id={id ? id + '-err' : undefined}>{error}</span>
  {:else if help}<span class="bd-help" id={id ? id + '-help' : undefined}>{help}</span>{/if}
</div>
