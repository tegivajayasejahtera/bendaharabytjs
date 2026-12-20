<script lang="ts">
  import Field from './Field.svelte';
  let {
    value = $bindable(''), label, help, error, required = false, type = 'text', placeholder, inputmode, autocomplete = 'off' as import('svelte/elements').FullAutoFill, maxlength, min, max, step,
    disabled = false, readonly = false, autofocus = false, id: idProp, size = 'md', oninput, onchange, onkeydown, ...rest
  }: {
    value?: string | number | null; label?: string; help?: string; error?: string; required?: boolean; type?: string; placeholder?: string;
    inputmode?: 'text' | 'numeric' | 'decimal' | 'search' | 'tel'; autocomplete?: import('svelte/elements').FullAutoFill | null; maxlength?: number; min?: string | number; max?: string | number; step?: string | number;
    disabled?: boolean; readonly?: boolean; autofocus?: boolean; id?: string; size?: 'sm' | 'md';
    oninput?: (e: Event) => void; onchange?: (e: Event) => void; onkeydown?: (e: KeyboardEvent) => void; [k: string]: unknown;
  } = $props();
  const uid = $props.id();
  const id = $derived(idProp ?? 'bd-in-' + uid);
</script>

<Field {label} {help} {error} {required} {id}>
  <!-- svelte-ignore a11y_autofocus -->
  <input
    {id} class="bd-input {size === 'sm' ? 'bd-input--sm' : ''}" {type} {placeholder} {inputmode} {autocomplete} {maxlength} {min} {max} {step} {disabled} {readonly} {autofocus}
    aria-invalid={error ? 'true' : undefined} aria-describedby={error ? id + '-err' : help ? id + '-help' : undefined}
    bind:value {oninput} {onchange} {onkeydown} {...rest}
  />
</Field>