<script lang="ts">
  import Field from '$lib/ui/Field.svelte';
  import { exponent } from '$domain/currency.js';
  import { symbolOf, formatNumber } from '$lib/i18n/format';

  let {
    value = $bindable(0), label, help, error, currency = 'IDR', id: idProp, required = false, placeholder = '0', autofocus = false, onchange
  }: {
    value?: number; label?: string; help?: string; error?: string; currency?: string; id?: string; required?: boolean; placeholder?: string; autofocus?: boolean; onchange?: () => void;
  } = $props();
  const uid = $props.id();
  const id = $derived(idProp ?? 'bd-amt-' + uid);
  const e = $derived(exponent(currency));
  let text = $state('');
  let focused = $state(false);

  $effect(() => {
    const v = value;
    const f = focused;
    if (!f) text = v ? formatNumber(v, currency) : '';
  });

  function oninput(ev: Event) {
    const raw = (ev.currentTarget as HTMLInputElement).value;
    const cleaned = raw.replace(/[^\d,]/g, '');
    const parts = cleaned.split(',');
    const int = (parts[0] ?? '').replace(/^0+(?=\d)/, '').slice(0, 15);
    const frac = (parts[1] ?? '').slice(0, e);
    const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    text = e > 0 && cleaned.includes(',') ? grouped + ',' + frac : grouped;
    value = Number(int || '0') * Math.pow(10, e) + (e > 0 ? Number(frac.padEnd(e, '0') || '0') : 0);
    onchange?.();
  }
</script>

<Field {label} {help} {error} {required} {id}>
  <div class="amt">
    <span class="amt__sym" aria-hidden="true">{symbolOf(currency)}</span>
    <!-- svelte-ignore a11y_autofocus -->
    <input
      {id} class="bd-input amt__in bd-num" inputmode={e > 0 ? 'decimal' : 'numeric'} autocomplete="off" {placeholder} {autofocus}
      value={text} {oninput} onfocus={() => (focused = true)} onblur={() => (focused = false)}
      aria-invalid={error ? 'true' : undefined} aria-describedby={error ? id + '-err' : help ? id + '-help' : undefined}
    />
  </div>
</Field>

<style>
  .amt {
    position: relative;
  }
  .amt__sym {
    position: absolute;
    left: var(--space-3);
    top: 50%;
    transform: translateY(-50%);
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
    pointer-events: none;
  }
  .amt :global(.amt__in) {
    padding-left: 48px;
    width: 100%;
  }
</style>
