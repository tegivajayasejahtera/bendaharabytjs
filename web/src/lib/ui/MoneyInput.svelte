<script lang="ts">
  import { tick } from 'svelte';
  import Field from './Field.svelte';
  import { exponent } from '$domain/currency.js';
  import { groupMoneyText } from '$lib/features/accounts/moneytext';

  let {
    value = $bindable(''), label, help, error, required = false, placeholder = '0', currency = 'IDR', decimals,
    autofocus = false, disabled = false, id: idProp, onchange
  }: {
    value?: string; label?: string; help?: string; error?: string; required?: boolean; placeholder?: string; currency?: string; decimals?: number;
    autofocus?: boolean; disabled?: boolean; id?: string; onchange?: () => void;
  } = $props();

  const uid = $props.id();
  const id = $derived(idProp ?? 'bd-money-' + uid);
  const exp = $derived(decimals ?? exponent(currency));
  let el = $state<HTMLInputElement | null>(null);
  let display = $state('');
  let emitted = $state<string | null>(null);

  // Follow the bound value when it changes from outside (prefill, row reset, edit).
  $effect(() => {
    const v = value ?? '';
    if (v !== emitted) {
      emitted = v;
      display = v ? groupMoneyText(v, v.length, exp).text : '';
    }
  });

  async function oninput(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const { text, caret } = groupMoneyText(input.value, input.selectionStart ?? input.value.length, exp);
    display = text;
    emitted = text;
    value = text;
    onchange?.();
    await tick();
    if (el) {
      el.value = text;
      el.setSelectionRange(caret, caret);
    }
  }
</script>

<Field {label} {help} {error} {required} {id}>
  <!-- svelte-ignore a11y_autofocus -->
  <input
    bind:this={el} {id} class="bd-input bd-num" inputmode={exp > 0 ? 'decimal' : 'numeric'} autocomplete="off" {placeholder} {autofocus} {disabled}
    value={display} {oninput}
    aria-invalid={error ? 'true' : undefined} aria-describedby={error ? id + '-err' : help ? id + '-help' : undefined}
  />
</Field>
