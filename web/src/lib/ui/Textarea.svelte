<script lang="ts">
  import Field from './Field.svelte';
  let {
    value = $bindable(''), label, help, error, placeholder, maxlength, rows = 3, id: idProp
  }: { value?: string; label?: string; help?: string; error?: string; placeholder?: string; maxlength?: number; rows?: number; id?: string } = $props();
  const uid = $props.id();
  const id = $derived(idProp ?? 'bd-ta-' + uid);
</script>

<Field {label} {help} {error} {id}>
  <textarea {id} class="bd-textarea" {rows} {placeholder} {maxlength} bind:value aria-invalid={error ? 'true' : undefined}></textarea>
</Field>