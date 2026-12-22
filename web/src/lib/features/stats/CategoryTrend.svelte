<script lang="ts">
  import Line from '$lib/charts/Line.svelte';
  import Select from '$lib/ui/Select.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { cycleByCategory, cycleTransactions } from '$lib/stores/selectors';
  import { monthsEndingAt } from './series';
  import { monthShort, formatCompact, formatMonth } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  let { month }: { month: string } = $props();
  const months = $derived(monthsEndingAt(month, 12));
  const topCats = $derived(ledger.categories.filter((c) => c.kind === 'expense' && !c.parent_id && !c.archived));
  const ranked = $derived(
    [...topCats].sort((a, b) => (cycleByCategory(month, 'expense').find((x) => x.category_id === b.id)?.amount ?? 0) - (cycleByCategory(month, 'expense').find((x) => x.category_id === a.id)?.amount ?? 0))
  );
  let chosen = $state('');
  const cat = $derived(chosen && topCats.some((c) => c.id === chosen) ? chosen : (ranked[0]?.id ?? ''));
  const ids = $derived(new Set([cat, ...ledger.categories.filter((c) => c.parent_id === cat).map((c) => c.id)]));
  const values = $derived(
    months.map((m) => {
      let s = 0;
      for (const t of cycleTransactions(m)) if (t.kind === 'expense' && t.category_id && ids.has(t.category_id)) s += t.base_amount;
      return s;
    })
  );
  const avg = $derived(values.map((_, i) => (i < 2 ? null : (values[i] + values[i - 1] + values[i - 2]) / 3)));
  const name = $derived(ledger.category(cat)?.name ?? '');
  const aria = $derived(t('Tren ' + name + ' dalam 12 periode: ', 'Trend for ' + name + ' over 12 periods: ') + values.map((v, i) => formatMonth(months[i], { short: true }) + ' ' + formatCompact(v)).join(', ') + '.');
</script>

{#if topCats.length}
  <section class="bd-card bd-card--pad" aria-label={t('Tren kategori', 'Category trend')}>
    <h2 class="bd-section-title" style="margin-bottom:var(--space-3)">{t('Tren kategori', 'Category trend')}</h2>
    <Select value={cat} onchange={(e) => (chosen = (e.currentTarget as HTMLSelectElement).value)} label={t('Kategori', 'Category')} options={ranked.map((c) => ({ value: c.id, label: c.name }))} />
    <div style="height:var(--space-3)"></div>
    <Line
      height={160} format={formatCompact} restartKey={cat}
      xLabels={months.map((m) => monthShort(Number(m.slice(5, 7))))} xTitles={months.map((m) => formatMonth(m))} labelEvery={2} ariaLabel={aria}
      series={[
        { id: 'avg', name: t('Rata-rata 3 bulan', '3-month average'), values: avg, colour: 'var(--color-border-strong)', dashed: true, width: 2 },
        { id: 'v', name: name, values, colour: 'var(--color-accent)', area: true }
      ]}
    />
    <p class="bd-caption" style="margin:var(--space-2) 0 0">{t('Garis putus-putus: rata-rata 3 bulan.', 'Dashed line: 3-month average.')}</p>
  </section>
{/if}
