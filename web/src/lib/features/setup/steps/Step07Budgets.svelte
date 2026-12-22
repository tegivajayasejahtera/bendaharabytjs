<!---->
<script lang="ts">
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import Switch from '$lib/ui/Switch.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { repo } from '$lib/db/repo';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { parseMinorText, minorToText } from '$lib/features/accounts/moneytext';
  import { formatMoney } from '$lib/i18n/format';
  import { buildBudgetGroups, groupSummary, type BudgetGroup } from '../budgetGroups';
  import { t } from '$lib/i18n/lang.svelte';

  let { data = $bindable() }: { data?: { items: Record<string, { amount: string; carry: boolean }> } } = $props();
  let prefill = data === undefined;
  if (!data) data = { items: {} };
  const templateOf = (id: string) => ledger.budgets.find((b) => b.category_id === id && b.month === '*');
  const groups = $derived(buildBudgetGroups(ledger.categories));
  // The step writes one optional cap per row: the level-1 parent plus its level-2 subcategories
  // (feedback 10, 2026-12-12). Totals stay parent-only so the two levels are never double counted.
  const rowIds = $derived(groups.flatMap((g) => [g.id, ...g.children.map((c) => c.id)]));
  const amountOf = (id: string) => parseMinorText(data!.items[id]?.amount ?? '', 'IDR');
  const configuredOf = (g: BudgetGroup) =>
    g.children.filter((c) => {
      const v = amountOf(c.id);
      return v !== null && v > 0;
    }).length;
  let expanded = $state<Record<string, boolean>>({});
  let initialized = false;

  $effect.pre(() => {
    if (prefill) {
      prefill = false;
      const items: Record<string, { amount: string; carry: boolean }> = {};
      // Prefill both levels so caps saved earlier (this wizard or the Anggaran page) come back.
      for (const id of rowIds) {
        const tpl = templateOf(id);
        items[id] = { amount: tpl ? minorToText(tpl.amount) : '', carry: !!tpl?.carry_over };
      }
      data!.items = items;
    }
    for (const id of rowIds) if (!data!.items[id]) data!.items[id] = { amount: '', carry: false };
    if (!initialized) {
      initialized = true;
      // Default: expand at most the 2 groups that already carry a budget (fresh wizard = none).
      let open = 0;
      for (const g of groups) {
        if (open >= 2) break;
        const v = parseMinorText(data!.items[g.id]?.amount ?? '', 'IDR');
        if (v !== null && v > 0) { expanded[g.id] = true; open++; }
      }
    }
  });

  let error = $state('');
  const total = $derived(groups.reduce((s, g) => s + Math.max(0, amountOf(g.id) ?? 0), 0));
  const nameOf = (id: string) => ledger.category(id)?.name ?? '';

  function toggle(id: string) { expanded[id] = !expanded[id]; }
  function isiCepat() {
    for (const g of groups) {
      const v = parseMinorText(data!.items[g.id]?.amount ?? '', 'IDR');
      expanded[g.id] = !(v !== null && v > 0);
    }
  }
  function tutupSemua() { expanded = {}; }

  export function validate(): string | null {
    error = '';
    for (const id of rowIds) {
      const raw = data!.items[id]?.amount ?? '';
      if (raw.trim()) {
        const v = parseMinorText(raw, 'IDR');
        if (v === null || v < 0) return (error = t('Isi batas untuk ' + nameOf(id) + ' dengan angka 0 atau lebih.', 'The cap for ' + nameOf(id) + ' must be 0 or more.'));
      }
    }
    return null;
  }
  export async function commit() {
    const ops: Parameters<typeof repo.batch>[0] = [];
    // Parents and subcategories both use the deterministic template id 'bud:<categoryId>:*'.
    for (const id of rowIds) {
      const it = data!.items[id];
      const v = it.amount.trim() ? (parseMinorText(it.amount, 'IDR') ?? 0) : 0;
      const tpl = templateOf(id);
      const bid = 'bud:' + id + ':*';
      if (v > 0) ops.push({ entity: 'budgets', id: bid, data: { id: bid, category_id: id, month: '*', amount: v, carry_over: it.carry ? 1 : 0, start_month: tpl?.start_month ?? session.currentMonth } });
      else if (tpl) ops.push({ entity: 'budgets', id: tpl.id, delete: true });
    }
    await repo.batch(ops);
  }
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <p class="bd-muted">{t('Opsional. Isi batas belanja bulanan untuk tiap kategori. Isi batas subkategori jika perlu. Biarkan kolom kosong jika tidak perlu batas.', 'Optional. Set a monthly spending cap for each category, and for specific subcategories if needed. Leave empty if not needed.')}</p>
  <div class="bd-card bd-card--pad bd-row" style="justify-content:space-between" data-testid="budget-total">
    <span>{t('Total anggaran', 'Total budget')}</span><strong class="bd-display bd-amount">{formatMoney(total, 'IDR')} / {t('bulan', 'month')}</strong>
  </div>
  <div class="bd-row" style="flex-wrap:wrap;gap:var(--space-2)">
    <Button variant="secondary" icon="sparkles" onclick={isiCepat}>{t('Isi cepat', 'Quick fill')}</Button>
    <Button variant="ghost" onclick={tutupSemua}>{t('Tutup semua', 'Collapse all')}</Button>
  </div>
  <div class="bd-card" data-testid="budget-groups">
    {#each groups as g (g.id)}
      <div class="acc">
        <button type="button" class="acc__head" aria-expanded={!!expanded[g.id]} onclick={() => toggle(g.id)} data-testid="budget-row">
          <Disc icon={g.icon} colour={g.colour} size="sm" />
          <span class="acc__body">
            <span class="acc__title">{g.name}</span>
            <span class="acc__sub">{groupSummary(amountOf(g.id), configuredOf(g))}</span>
          </span>
          <span class="acc__chev"><Icon name={expanded[g.id] ? 'chevron-up' : 'chevron-down'} size="sm" /></span>
        </button>
        {#if expanded[g.id]}
          <div class="acc__panel">
            <div class="bd-page" style="gap:var(--space-2)">
              <MoneyInput label={t('Batas per bulan (Rp)', 'Monthly cap (Rp)')} bind:value={data.items[g.id].amount} />
              <Switch bind:checked={data.items[g.id].carry} label={t('Bawa sisa ke bulan depan', 'Carry over')} help={t('Sisa anggaran bulan ini menambah batas bulan depan.', "This month's leftover is added to next month.")} />
            </div>
            {#if g.children.length}
              <div class="acc__subs" data-testid="budget-subs">
                <span class="bd-caption">{t('Batas subkategori (opsional)', 'Subcategory caps (optional)')}</span>
                {#each g.children as child (child.id)}
                  <div class="acc__sub" data-testid="budget-sub-row">
                    <MoneyInput label={child.name} bind:value={data.items[child.id].amount} />
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      </div>
    {/each}
  </div>
  {#if error}<div class="bd-error" role="alert">{error}</div>{/if}
</div>

<style>
  .acc {
    border-top: var(--border-width) solid var(--color-border);
  }
  .acc:first-child {
    border-top: 0;
  }
  .acc__head {
    width: 100%;
    min-height: var(--bd-touch);
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-2);
    background: none;
    border: 0;
    text-align: left;
    cursor: pointer;
  }
  .acc__body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .acc__title {
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .acc__sub {
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
  }
  .acc__chev {
    flex: none;
    display: inline-flex;
    align-items: center;
    color: var(--color-text-muted);
  }
  .acc__panel {
    padding: 0 var(--space-2) var(--space-3);
  }
  /* Nested subcategory caps: a compact indented list keeps the accordion short (feedback 10). */
  .acc__subs {
    margin-top: var(--space-3);
    padding-left: var(--space-3);
    border-left: var(--border-width) solid var(--color-border);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
</style>
