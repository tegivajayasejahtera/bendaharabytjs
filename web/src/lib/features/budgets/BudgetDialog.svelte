<script lang="ts">
  import { base } from '$app/paths';
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Switch from '$lib/ui/Switch.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import AmountField from './AmountField.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { budgetCycleFor, budgetSummaryCycle } from '$lib/stores/selectors';
  import { saveBudget, removeBudget, budgetId } from '$lib/actions/budget';
  import { readDraft, writeDraft, clearDraft } from '$lib/features/drafts/drafts';
  import { formatDate, formatMonth } from '$lib/i18n/format';
  import { toast } from '$lib/stores/ui.svelte';
  import { haptic } from '$lib/motion/haptics';
  import { t } from '$lib/i18n/lang.svelte';

  let { categoryId = null, month, open = $bindable(false) }: { categoryId?: string | null; month: string; open?: boolean } = $props();

  const cycle = $derived(budgetCycleFor(month));
  const cycleMonth = $derived(cycle.monthKey);
  const periodLabel = $derived(formatDate(cycle.period.start, { short: true }) + ' – ' + formatDate(cycle.period.end));

  /** A draft older than this is dropped instead of resumed (feedback 11, 2026-12-12). */
  const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

  let cat = $state('');
  let amount = $state(0);
  let carry = $state(false);
  let only = $state(false);
  let busy = $state(false);
  let confirmDel = $state(false);
  let wasOpen = false;
  let submitted = $state(false);
  let draftSaved = $state(false);

  const budgeted = $derived(new Set(ledger.budgets.filter((b) => b.month === '*').map((b) => b.category_id)));
  const choices = $derived(ledger.categories.filter((c) => c.kind === 'expense' && !c.parent_id && !c.archived && !budgeted.has(c.id)));
  const existing = $derived(!!categoryId && ledger.budgets.some((b) => b.category_id === categoryId));
  const catName = $derived(ledger.category(cat)?.name ?? '');

  /** One draft per category and month, or one shared draft for a brand-new cap. */
  function draftName(): string {
    return categoryId ? 'anggaran:' + categoryId + ':' + cycleMonth : 'anggaran:baru';
  }

  $effect(() => {
    if (open && !wasOpen) {
      submitted = false;
      draftSaved = false;
      cat = categoryId ?? choices[0]?.id ?? '';
      // The field edits the category's OWN cap: the rolled-up total already includes the subcategories.
      const it = categoryId ? budgetSummaryCycle(cycleMonth).items.find((i) => i.category_id === categoryId) : undefined;
      const tpl = categoryId ? ledger.get('budgets', budgetId(categoryId, '*')) : undefined;
      amount = it?.own_effective ?? tpl?.amount ?? 0;
      carry = !!tpl?.carry_over;
      only = !!categoryId && !!ledger.get('budgets', budgetId(categoryId, cycleMonth));
      void resumeDraft(draftName());
    }
    wasOpen = open;
  });

  /** Restore the unsaved form snapshot; a draft past its 30-day lifetime is dropped instead. */
  async function resumeDraft(name: string) {
    const env = await readDraft<{ amount: number; carry: boolean; only: boolean }>(name);
    if (!env || !open || name !== draftName()) return;
    const age = Date.now() - Date.parse(env.saved_at);
    if (!(age >= 0) || age > DRAFT_TTL_MS) {
      clearDraft(name);
      return;
    }
    amount = env.value.amount ?? 0;
    carry = !!env.value.carry;
    only = !!env.value.only;
    draftSaved = true;
  }

  /** Snapshot the raw field values (never the roll-up) whenever the member edits the form. */
  function saveDraft() {
    writeDraft(draftName(), { amount, carry, only });
  }

  function startOver() {
    clearDraft(draftName());
    draftSaved = false;
    amount = 0;
    carry = false;
    only = false;
  }

  const error = $derived(submitted && !cat ? t('Pilih kategori.', 'Choose a category.') : '');
  const amountError = $derived(submitted && amount <= 0 ? t('Batas harus lebih dari 0.', 'Cap must be greater than 0.') : '');

  async function save() {
    submitted = true;
    if (!cat || amount <= 0) {
      haptic('error');
      return;
    }
    busy = true;
    try {
      await saveBudget({ categoryId: cat, amount, carryOver: carry, onlyMonth: only ? cycleMonth : null, viewMonth: cycleMonth });
      clearDraft(draftName());
      draftSaved = false;
      haptic('success');
      toast(t('Batas untuk ' + catName + ' tersimpan', 'Cap for ' + catName + ' saved'), { tone: 'success' });
      open = false;
    } finally {
      busy = false;
    }
  }
  async function del() {
    if (!categoryId) return;
    await removeBudget(categoryId);
    clearDraft(draftName());
    draftSaved = false;
    toast(t('Batas dihapus', 'Cap deleted'));
    open = false;
  }
</script>

<Sheet bind:open title={categoryId ? t('Batas ' + (ledger.category(categoryId)?.name ?? ''), 'Cap for ' + (ledger.category(categoryId)?.name ?? '')) : t('Atur batas anggaran', 'Set budget cap')}>
  <div class="bdl">
    {#if draftSaved}
      <div class="bdl__draft" data-testid="draft-banner" role="status">
        <span>{t('Draf dilanjutkan', 'Draft resumed')}</span>
        <button type="button" class="bdl__draft-reset" onclick={startOver}>{t('Mulai baru', 'Start over')}</button>
      </div>
    {/if}
    {#if !categoryId}
      {#if choices.length}
        <Select bind:value={cat} label={t('Kategori', 'Category')} {error} options={choices.map((c) => ({ value: c.id, label: c.name }))} />
      {:else}
        <p class="bd-muted">{t('Semua kategori pengeluaran sudah punya batas.', 'Every expense category already has a cap.')}</p>
      {/if}
    {/if}
    <AmountField bind:value={amount} label={t('Batas bulanan', 'Monthly cap')} error={amountError} autofocus onchange={saveDraft} />
    <Switch bind:checked={carry} label={t('Bawa sisa ke bulan depan', 'Carry the remainder to next month')} help={t('Sisa anggaran bulan ini menambah batas bulan depan. Belanja yang melebihi batas bulan ini mengurangi batas bulan depan.', 'This month\'s remainder (or overspend) is added to next month\'s cap.')} disabled={only} onchange={saveDraft} />
    <Switch bind:checked={only} label={t('Hanya untuk siklus ' + formatMonth(cycleMonth), 'Only for the ' + formatMonth(cycleMonth) + ' cycle')} help={t('Batas ini berlaku untuk periode ' + periodLabel + '. Bulan lain tetap memakai batas bulanan.', 'Applies to ' + periodLabel + '; other months keep the monthly cap.')} onchange={saveDraft} />
    {#if categoryId}<a class="bdl__link" href="{base}/anggaran/{categoryId}">{t('Lihat rincian kategori', 'View category details')}</a>{/if}
  </div>
  {#snippet footer()}
    {#if existing}<Button variant="danger" onclick={() => (confirmDel = true)}>{t('Hapus batas', 'Delete cap')}</Button>{/if}
    <span class="bd-spacer"></span>
    <Button variant="primary" loading={busy} disabled={!categoryId && !choices.length} onclick={save}>{t('Simpan', 'Save')}</Button>
  {/snippet}
</Sheet>

<ConfirmDialog bind:open={confirmDel} title={t('Hapus batas?', 'Delete cap?')} message={t('Batas anggaran untuk ' + (ledger.category(categoryId ?? '')?.name ?? '') + ' akan dihapus untuk semua bulan.', 'The budget cap for ' + (ledger.category(categoryId ?? '')?.name ?? '') + ' will be removed for all months.')} confirmLabel={t('Hapus batas', 'Delete')} danger onconfirm={del} />

<style>
  .bdl {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .bdl__link {
    color: var(--color-accent-text);
    min-height: var(--bd-touch);
    display: inline-flex;
    align-items: center;
    font-size: var(--text-sm-size);
  }
  /* Quiet "draft resumed" banner (feedback 11): restored values, with a way back to a blank form. */
  .bdl__draft {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    background: var(--color-surface-sunken);
    color: var(--color-text-muted);
    font-size: var(--text-caption-size);
  }
  .bdl__draft-reset {
    min-height: var(--bd-touch);
    padding: 0 var(--space-2);
    border: 0;
    background: none;
    color: var(--color-accent-text);
    font-size: var(--text-sm-size);
    cursor: pointer;
  }
</style>
