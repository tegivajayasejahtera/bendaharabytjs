<script lang="ts">
  import Field from './Field.svelte';
  let {
    value = $bindable(''), options, label, help, error, required = false, disabled = false, id: idProp, onchange, placeholder
  }: {
    value?: string | number | null; options: { value: string | number; label: string; disabled?: boolean }[]; label?: string; help?: string; error?: string;
    required?: boolean; disabled?: boolean; id?: string; onchange?: (e: Event) => void; placeholder?: string;
  } = $props();
  const uid = $props.id();
  const id = $derived(idProp ?? 'bd-sel-' + uid);
</script>

<Field {label} {help} {error} {required} {id}>
  <select {id} class="bd-select" bind:value {disabled} {onchange} aria-invalid={error ? 'true' : undefined}>
    {#if placeholder}<option value="" disabled>{placeholder}</option>{/if}
    {#each options as o (o.value)}<option value={o.value} disabled={o.disabled}>{o.label}</option>{/each}
  </select>
</Field>