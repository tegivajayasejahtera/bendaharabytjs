<script lang="ts">
  import Sheet from './Sheet.svelte';
  import Icon from './Icon.svelte';
  import IconButton from './IconButton.svelte';
  import { monthNames, formatMonth } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';
  import { session } from '$lib/stores/session.svelte';

  // variant 'ghost' = compact button (e.g. the Statistik period row); 'caption' = inline period
  // label inside page content: Hero saldo (2026-12-11), now also Riwayat/Anggaran/Akun
  // after the navbar picker was removed (2026-12-12).
  let {
    value, onchange, min, max, variant = 'ghost'
  }: {
    value: string;
    onchange: (m: string) => void;
    min?: string;
    max?: string;
    variant?: 'ghost' | 'caption';
  } = $props();
  let open = $state(false);
  let year = $state(new Date().getFullYear());
  $effect(() => {
    if (open) year = Number(value.slice(0, 4));
  });
  const maxM = $derived(max ?? String(Number(session.currentMonth.slice(0, 4)) + 1) + '-12');
  const label = $derived(t('Periode ' + formatMonth(value) + ', ganti bulan', 'Period ' + formatMonth(value) + ', change month'));
  const months = $derived(monthNames(true));
  function pick(i: number) {
    const m = year + '-' + String(i + 1).padStart(2, '0');
    open = false;
    if (m !== value) onchange(m);
  }
  function disabled(i: number) {
    const m = year + '-' + String(i + 1).padStart(2, '0');
    return (!!min && m < min) || m > maxM;
  }
</script>

{#if variant === 'caption'}
  <button type="button" class="bd-period" onclick={() => (open = true)} aria-haspopup="dialog" aria-expanded={open} aria-label={formatMonth(value, { short: true }) + ', ' + label} title={label} data-testid="month-switcher">
    <span>{formatMonth(value, { short: true })}</span><Icon name="chevron-down" size="sm" />
  </button>
{:else}
  <button type="button" class="bd-btn bd-btn--ghost bd-btn--sm" onclick={() => (open = true)} aria-haspopup="dialog" aria-expanded={open} data-testid="month-switcher">
    {formatMonth(value, { short: true })}<Icon name="chevron-down" size="sm" />
  </button>
{/if}

<Sheet bind:open title={t('Pilih bulan', 'Choose month')}>
  <div class="bd-row" style="justify-content:space-between;margin-bottom:var(--space-3)">
    <IconButton icon="chevron-left" label={t('Tahun sebelumnya', 'Previous year')} onclick={() => year--} />
    <strong class="bd-display" style="font-size:var(--text-h5-size)">{year}</strong>
    <IconButton icon="chevron-right" label={t('Tahun berikutnya', 'Next year')} onclick={() => year++} />
  </div>
  <div class="bd-grid-3">
    {#each months as mn, i (i)}
      <button type="button" class="bd-chip" style="justify-content:center" aria-pressed={value === year + '-' + String(i + 1).padStart(2, '0')} disabled={disabled(i)} onclick={() => pick(i)}>{mn}</button>
    {/each}
  </div>
</Sheet>

<style>
  /* Period label: reads as text, taps as a control (44 px target, no button chrome). */
  .bd-period {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    align-self: flex-start;
    min-height: var(--bd-touch);
    margin-left: calc(var(--space-2) * -1);
    padding: 0 var(--space-2);
    border: 0;
    background: none;
    color: var(--color-text-muted);
    font-size: var(--text-caption-size);
    line-height: var(--text-caption-line);
    cursor: pointer;
    transition: color var(--bd-dur-micro) var(--bd-ease-out);
  }
  .bd-period:hover,
  .bd-period[aria-expanded="true"] {
    color: var(--color-text);
  }
</style>
