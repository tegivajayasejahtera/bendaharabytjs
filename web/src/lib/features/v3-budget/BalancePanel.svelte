<script lang="ts">
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { ui, toast } from '$lib/stores/ui.svelte';
  import { budgetCycleFor, budgetGroupsFor, periodTotals, split503020Now, warnBeforeOverEnabled } from '$lib/stores/selectors';
  import { formatDate, formatMoney } from '$lib/i18n/format';
  import Button from '$lib/ui/Button.svelte';
  import Meter from '$lib/ui/Meter.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  import { canEditLedgerSettings } from '$lib/features/v3-wealth/shared';
  import { buildAutoBudgetPlan, normalizeAutoBudgetState } from './autoBudget';
  import { runAutoBudget } from './autoBudgetRun';

  const GROUPS = $derived([
    { key: 'need' as const, label: t('Kebutuhan', 'Needs'), pct: 50, hint: t('Makan, transportasi, tagihan, sewa', 'Food, transport, bills, rent') },
    { key: 'want' as const, label: t('Keinginan', 'Wants'), pct: 30, hint: t('Hiburan, jajan, hobi', 'Entertainment, treats, hobbies') },
    { key: 'saving' as const, label: t('Tabungan & investasi', 'Savings & investments'), pct: 20, hint: t('Dana darurat, tujuan, aset', 'Emergency fund, goals, assets') }
  ]);

  let busy = $state(false);

  const month = $derived(ui.month);
  const cycle = $derived(budgetCycleFor(month));
  const monthKey = $derived(cycle.monthKey);
  const periodLabel = $derived(formatDate(cycle.period.start, { short: true }) + ' – ' + formatDate(cycle.period.end));
  const groups = $derived(budgetGroupsFor(monthKey));
  const income = $derived(periodTotals(monthKey).income);
  const split = $derived(split503020Now(income));
  const baseCur = $derived(session.me?.ledger.base_currency ?? 'IDR');
  const budgetMethod = $derived(ledger.setting<string>('budget_method') === 'balanced' ? 'balanced' : 'custom');
  const autoState = $derived(normalizeAutoBudgetState(ledger.setting<unknown>('auto_budget')));
  const warnOn = $derived(warnBeforeOverEnabled());
  const canEdit = $derived(canEditLedgerSettings());

  // Live preview of the auto plan: tells us how many manual caps the watcher is preserving.
  const preview = $derived(
    buildAutoBudgetPlan({
      method: budgetMethod,
      monthKey,
      income,
      categories: ledger.categories,
      budgets: ledger.budgets,
      state: autoState
    })
  );
  const manualCount = $derived(preview.manualOverrides.length);
  const statusText = $derived.by(() => {
    if (budgetMethod !== 'balanced') return t('Dalam mode Kustom, batas tiap kategori diatur manual. Pilih Terapkan 50/30/20 untuk beralih ke mode Seimbang pada periode ini.', 'Custom mode: category caps are manual. Apply switches to Balanced 50/30/20 for this period.');
    if (income <= 0) return t('Mode otomatis 50/30/20 aktif. Catat pemasukan pada periode ini agar Bendahara mengisi target secara otomatis.', '50/30/20 auto mode is active. Record income this period so targets fill automatically.');
    if (preview.skipReason === 'no-categories') return t('Mode otomatis 50/30/20 aktif. Belum ada kategori pengeluaran yang masuk kelompok anggaran.', '50/30/20 auto mode is active, but there are no grouped expense categories yet.');
    if (manualCount > 0) return t('Mode otomatis 50/30/20 aktif. Bendahara tidak mengubah ' + manualCount + ' batas yang diatur manual.', '50/30/20 auto is active. ' + manualCount + ' manual caps are kept.');
    return t('Mode otomatis 50/30/20 aktif untuk periode ini.', '50/30/20 auto is active for this period.');
  });

  function targetOf(key: 'need' | 'want' | 'saving') { return key === 'need' ? split.need : key === 'want' ? split.want : split.saving; }

  async function applyBalanced() {
    if (busy || income <= 0 || !canEdit) return;
    busy = true;
    try {
      const res = await runAutoBudget({ force: true, enableBalanced: true, monthKey });
      if (!res.ok) {
        toast(res.error ?? t('Gagal menerapkan anggaran.', 'Failed to apply the budget.'), { tone: 'error' });
      } else if (res.skipped === 'readonly' || res.skipped === 'not-ready') {
        toast(t('Hanya Owner ruang ini yang bisa mengubah preferensi keuangan.', 'Financial preferences can only be changed by the space Owner.'), { tone: 'warning' });
      } else {
        toast(t('Anggaran 50/30/20 diterapkan untuk periode ini.', '50/30/20 budget applied for this period.'), { tone: 'success' });
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : t('Gagal menerapkan anggaran.', 'Failed to apply the budget.'), { tone: 'error' });
    } finally {
      busy = false;
    }
  }
</script>

<section class="bal bd-card" aria-label={t('Anggaran 50/30/20', '50/30/20 budget')}>
  <div class="bal__head">
    <div>
      <h2 class="bd-section-title">{t('Anggaran 50/30/20', '50/30/20 budget')}</h2>
      <p class="bal__sub">{t('Bagi pemasukan periode ini (' + periodLabel + '): 50% kebutuhan, 30% keinginan, 20% tabungan.', 'Split this period\'s income (' + periodLabel + '): 50% needs, 30% wants, 20% savings.')}</p>
      <p class="bal__status" role="status" aria-live="polite">{statusText}</p>
    </div>
    <Button size="sm" variant="secondary" icon="sliders" onclick={applyBalanced} disabled={busy || income <= 0 || !canEdit}>
      {busy ? t('Menerapkan…', 'Applying…') : budgetMethod === 'balanced' ? t('Terapkan ulang 50/30/20', 'Re-apply 50/30/20') : t('Terapkan 50/30/20', 'Apply 50/30/20')}
    </Button>
  </div>
  {#if income <= 0}
    <p class="bal__empty"><Icon name="info" size="sm" /> {t('Catat pemasukan pada periode ini agar Bendahara bisa menghitung target.', 'Record income in this period first so the targets can be calculated.')}</p>
  {/if}
  <div class="bal__grid">
    {#each GROUPS as g (g.key)}
      {@const grp = groups.groups[g.key]}
      {@const target = targetOf(g.key)}
      {@const cap = grp.budget > 0 ? grp.budget : target}
      <div class="bal__item">
        <div class="bal__itemhead">
          <span class="bal__label">{g.label} <span class="bal__pct">{g.pct}%</span></span>
          <strong class="bd-num">{formatMoney(target, baseCur)}</strong>
        </div>
        <Meter value={grp.spent} max={Math.max(1, cap)} status={warnOn ? (grp.spent > cap ? 'over' : cap > 0 && grp.spent / cap >= 0.8 ? 'warn' : 'ok') : 'accent'} label={t('Pengeluaran untuk ', 'Used ') + g.label} />
        <div class="bal__meta">
          <span class="bd-num">{t('Terpakai ', 'Used ')}{formatMoney(grp.spent, baseCur)}</span>
          <span class="bd-num">{grp.budget > 0 ? t('Batas ', 'Limit ') + formatMoney(grp.budget, baseCur) : t('Belum ada batas', 'No limit yet')}</span>
        </div>
        <span class="bal__hint">{g.hint}</span>
      </div>
    {/each}
  </div>
</section>

<style>
  .bal { padding: var(--space-4); margin-bottom: var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }
  .bal__head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
  .bal__head h2 { margin: 0 0 2px; }
  .bal__sub { margin: 0; font-size: 13px; color: var(--color-text-muted); }
  .bal__status { margin: 4px 0 0; font-size: 12px; color: var(--color-text-muted); }
  .bal__empty { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12px; color: var(--color-text-muted); }
  .bal__grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); }
  .bal__item { display: flex; flex-direction: column; gap: 6px; padding: var(--space-3); border: 1px solid var(--color-border); border-radius: var(--radius-md); background: var(--color-surface); }
  .bal__itemhead { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; }
  .bal__label { font-size: 13px; font-weight: 600; }
  .bal__pct { font-size: 11px; font-weight: 500; color: var(--color-text-muted); }
  .bal__meta { display: flex; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; font-size: 11px; color: var(--color-text-muted); }
  .bal__hint { font-size: 11px; color: var(--color-text-muted); }
  @media (max-width: 760px) { .bal__grid { grid-template-columns: 1fr; } }
</style>
