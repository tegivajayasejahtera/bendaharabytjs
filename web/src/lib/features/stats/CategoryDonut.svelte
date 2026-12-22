<script lang="ts">
  import Donut from '$lib/charts/Donut.svelte';
  import CountUp from '$lib/ui/CountUp.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { topWithOther } from '$lib/charts/scale';
  import { cycleByCategory } from '$lib/stores/selectors';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { formatCompact, formatMoney } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  let { month }: { month: string } = $props();
  const PALETTE = ['cat-3', 'cat-1', 'cat-2', 'cat-5', 'cat-4', 'cat-8', 'cat-7'];
  interface Entry { id: string | null; label: string; value: number }

  let drill = $state<string | null>(null);
  let selected = $state<number | null>(null);
  const tops = $derived(cycleByCategory(month, 'expense'));
  const name = (id: string) => ledger.category(id)?.name ?? t('Kategori', 'Category');

  const entries = $derived.by<Entry[]>(() => {
    if (drill) {
      const top = tops.find((x) => x.category_id === drill);
      return (top?.children ?? []).map((c) => ({ id: c.category_id, label: c.category_id === drill ? t(name(drill) + ' (tanpa subkategori)', 'Directly in ' + name(drill)) : name(c.category_id), value: c.amount }));
    }
    const base = tops.map((t) => ({ id: t.category_id as string | null, label: name(t.category_id), value: t.amount }));
    return topWithOther(base, 6, (_r, value) => ({ id: null, label: t('Lainnya', 'Other'), value }));
  });
  const total = $derived(entries.reduce((s, e) => s + e.value, 0));
  const colour = (i: number, e: Entry) => 'var(--bd-' + (e.id === null ? 'cat-0' : PALETTE[i % PALETTE.length]) + ')';
  const slices = $derived(entries.map((e, i) => ({ label: e.label, value: e.value, colour: colour(i, e) })));
  const hasKids = (id: string | null) => !drill && id != null && (tops.find((t) => t.category_id === id)?.children.length ?? 0) > 0 && !(tops.find((t) => t.category_id === id)?.children.every((c) => c.category_id === id));

  function pick(i: number) {
    const e = entries[i];
    if (!e) return;
    if (e.id && hasKids(e.id)) {
      drill = e.id;
      selected = null;
    } else selected = selected === i ? null : i;
  }
  $effect(() => {
    void month;
    drill = null;
    selected = null;
  });
  const shown = $derived(selected != null ? entries[selected] : null);
  const aria = $derived(t('Pengeluaran per kategori: ', 'Spending by category: ') + entries.map((e) => e.label + ' ' + formatMoney(e.value, 'IDR')).join(', ') + '.');
</script>

<section class="bd-card bd-card--pad" aria-label={t('Pengeluaran per kategori', 'Category')}>
  <div class="cd__head">
    <h2 class="bd-section-title">{t('Pengeluaran per kategori', 'Category')}</h2>
    {#if drill}
      <button type="button" class="bd-chip" onclick={() => { drill = null; selected = null; }}><Icon name="chevron-left" size="sm" />{t('Kembali ke semua kategori', 'All categories')}</button>
    {/if}
  </div>
  {#if drill}<p class="bd-caption" style="margin:0 0 var(--space-2)">{t('Subkategori', 'Subcategories of')} {name(drill)}</p>{/if}
  <Donut {slices} {selected} onselect={pick} ariaLabel={aria}>
    {#snippet centre()}
      <span class="bd-caption">{shown ? shown.label : drill ? name(drill) : t('Total pengeluaran', 'Total spending')}</span>
      <CountUp class="bd-display" value={shown ? shown.value : total} format={formatCompact} />
      {#if shown && total > 0}<span class="bd-caption bd-num">{Math.round((shown.value / total) * 100)}%</span>{/if}
    {/snippet}
  </Donut>
  <ul class="cd__list">
    {#each entries as e, i (e.label)}
      <li>
        <button type="button" class="cd__row" aria-pressed={selected === i} onclick={() => pick(i)}>
          <i style="background:{colour(i, e)}"></i>
          <span class="cd__name">{e.label}</span>
          <span class="bd-num">{formatCompact(e.value)}</span>
          <span class="bd-caption bd-num cd__pct">{total > 0 ? Math.round((e.value / total) * 100) : 0}%</span>
          {#if hasKids(e.id)}<Icon name="chevron-right" size="sm" class="bd-item__chev" />{:else}<span style="width:16px"></span>{/if}
        </button>
      </li>
    {/each}
  </ul>
</section>

<style>
  .cd__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: var(--space-3);
  }
  .cd__list {
    list-style: none;
    margin: var(--space-4) 0 0;
    padding: 0;
  }
  .cd__row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
    min-height: var(--bd-touch);
    background: none;
    border: 0;
    border-top: var(--border-width) solid var(--color-border);
    padding: 0;
    cursor: pointer;
    font-size: var(--text-sm-size);
    text-align: left;
  }
  .cd__row[aria-pressed='true'] {
    background: var(--color-accent-subtle);
  }
  .cd__row i {
    width: 10px;
    height: 10px;
    border-radius: 3px;
    flex: none;
    margin-left: 2px;
  }
  .cd__name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cd__pct {
    width: 34px;
    text-align: right;
  }
</style>
