<script lang="ts">
  let {
    type = 'checkbox', checked = $bindable(false), group = $bindable(''), value = '', label, help, disabled = false, name, onchange
  }: {
    type?: 'checkbox' | 'radio'; checked?: boolean; group?: string; value?: string; label: string; help?: string; disabled?: boolean; name?: string; onchange?: (e: Event) => void;
  } = $props();
</script>

<label class="bd-choice" style="min-height:var(--bd-touch);align-items:center">
  {#if type === 'radio'}
    <input type="radio" {name} {value} bind:group {disabled} {onchange} />
  {:else}
    <input type="checkbox" bind:checked {disabled} {onchange} />
  {/if}
  <span class="bd-choice__text">
    <span>{label}</span>
    {#if help}<span class="bd-choice__help">{help}</span>{/if}
  </span>
</label>
