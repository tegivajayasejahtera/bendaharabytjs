<script lang="ts">
  let { checked = $bindable(false), label, help, disabled = false, hideLabel = false, onchange }: { checked?: boolean; label: string; help?: string; disabled?: boolean; hideLabel?: boolean; onchange?: (e: Event) => void } = $props();
</script>

<label class="bd-switch" style="min-height:var(--bd-touch);justify-content:space-between;width:100%;gap:var(--space-3)">
  <span class="bd-choice__text" class:bd-visually-hidden={hideLabel}>
    <span>{label}</span>
    {#if help}<span class="bd-choice__help">{help}</span>{/if}
  </span>
  <input type="checkbox" role="switch" bind:checked {disabled} {onchange} />
</label>