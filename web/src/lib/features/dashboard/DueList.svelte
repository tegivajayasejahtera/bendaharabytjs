<script lang="ts">
  import { base } from '$app/paths';
  import Disc from '$lib/ui/Disc.svelte';
  import Button from '$lib/ui/Button.svelte';
  import PayCardSheet from '$lib/features/cards/PayCardSheet.svelte';
  import PayInstalmentSheet from '$lib/features/loans/PayInstalmentSheet.svelte';
  import PayRecurringSheet from '$lib/features/recurring/PayRecurringSheet.svelte';
  import { dueList, type DueItem as BaseDue } from '$lib/stores/selectors';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { payOccurrence, skipOccurrence } from '$lib/actions/recurring';
  import { formatMoney, dueLabel } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';
  import { flyIn, stagger } from '$lib/motion/transitions';
  import { haptic } from '$lib/motion/haptics';

  type DueItem = BaseDue & { kind?: string; k?: number; direction?: string };
  let { days = 7, limit = 0, full = false }: { days?: number; limit?: number; full?: boolean } = $props();

  const all = $derived(dueList(session.today, days) as DueItem[]);
  const items = $derived(limit > 0 ? all.slice(0, limit) : all);

  let cardId = $state('');
  let cardOpen = $state(false);
  let loanId = $state('');
  let loanK = $state<number | null>(null);
  let loanOpen = $state(false);
  let ruleId = $state('');
  let ruleDate = $state('');
  let ruleOpen = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let longFired = false;

  function key(i: DueItem) {
    return i.type + ':' + i.ref_id + ':' + i.date;
  }
  function icon(i: DueItem) {
    if (i.type === 'card') return 'credit-card';
    if (i.type === 'loan') return 'hand-coins';
    return ledger.category(ledger.get('recurring', i.ref_id)?.category_id)?.icon ?? 'receipt';
  }
  function colour(i: DueItem) {
    if (i.type === 'card') return 'cat-3';
    if (i.type === 'loan') return 'cat-8';
    return ledger.category(ledger.get('recurring', i.ref_id)?.category_id)?.colour ?? 'cat-4';
  }
  function href(i: DueItem) {
    if (i.type === 'card') return base + '/akun/' + i.ref_id + '/tagihan';
    if (i.type === 'loan') return base + '/pinjaman/' + i.ref_id;
    return base + '/tagihan';
  }
  function verb(i: DueItem) {
    if (i.type === 'recurring') return i.kind === 'income' ? t('Catat', 'Record') : t('Bayar', 'Pay');
    if (i.type === 'loan') return i.direction === 'receivable' ? t('Catat', 'Record') : t('Bayar', 'Pay');
    return t('Bayar', 'Pay');
  }
  function dueText(date: string): string {
    const id = dueLabel(date, session.today);
    const late = /^Telat (\d+) hari$/.exec(id);
    if (late) return t(id, 'Overdue by ' + late[1] + (late[1] === '1' ? ' day' : ' days'));
    if (id === 'Hari ini') return t(id, 'Today');
    if (id === 'Besok') return t(id, 'Tomorrow');
    const soon = /^dalam (\d+) hari$/.exec(id);
    if (soon) return t(id, 'in ' + soon[1] + (soon[1] === '1' ? ' day' : ' days'));
    return id;
  }

  async function act(i: DueItem) {
    if (longFired) {
      longFired = false;
      return;
    }
    if (i.type === 'card') {
      cardId = i.ref_id;
      cardOpen = true;
    } else if (i.type === 'loan') {
      loanId = i.ref_id;
      loanK = i.k ?? null;
      loanOpen = true;
    } else {
      const r = ledger.get('recurring', i.ref_id);
      if (r) await payOccurrence(r, i.date);
    }
  }
  function down(i: DueItem) {
    longFired = false;
    if (i.type !== 'recurring') return;
    timer = setTimeout(() => {
      longFired = true;
      haptic('tick');
      ruleId = i.ref_id;
      ruleDate = i.date;
      ruleOpen = true;
    }, 500);
  }
  function up() {
    clearTimeout(timer);
  }
  async function skip(i: DueItem) {
    const r = ledger.get('recurring', i.ref_id);
    if (r) await skipOccurrence(r, i.date);
  }
  function openRule(i: DueItem) {
    ruleId = i.ref_id;
    ruleDate = i.date;
    ruleOpen = true;
  }
</script>

{#if items.length}
  <div class="bd-card" role="list" aria-label={t('Tagihan, cicilan, dan pemasukan menurut tanggal jatuh tempo', 'Bills to pay')}>
    {#each items as i, n (key(i))}
      <div class="due" class:due--full={full} role="listitem" in:flyIn={{ y: 8, delay: stagger(n) }}>
        {#if full && i.type === 'recurring'}
          <button type="button" class="due__main" onclick={() => openRule(i)}>
            <Disc icon={icon(i)} colour={colour(i)} />
            <span class="bd-item__body">
              <span class="bd-item__title">{i.title}</span>
              <span class="bd-item__sub bd-num" class:due__late={i.status === 'telat'}>{dueText(i.date)} · {formatMoney(i.amount, i.currency)}</span>
            </span>
          </button>
        {:else}
          <a class="due__main" href={href(i)}>
            <Disc icon={icon(i)} colour={colour(i)} />
            <span class="bd-item__body">
              <span class="bd-item__title">{i.title}</span>
              <span class="bd-item__sub bd-num" class:due__late={i.status === 'telat'}>{dueText(i.date)} · {formatMoney(i.amount, i.currency)}</span>
            </span>
          </a>
        {/if}
        <div class="due__act">
          <Button
            size="sm" variant="ghost" aria-label={verb(i) + ' ' + i.title}
            onpointerdown={() => down(i)} onpointerup={up} onpointerleave={up} onpointercancel={up}
            onclick={() => act(i)}
          >{verb(i)}</Button>
          {#if full && i.type === 'recurring'}<Button size="sm" variant="ghost" aria-label={t('Lewati', 'Skip') + ' ' + i.title} onclick={() => skip(i)}>{t('Lewati', 'Skip')}</Button>{/if}
        </div>
      </div>
    {/each}
  </div>
{/if}

<PayCardSheet accountId={cardId} bind:open={cardOpen} />
<PayInstalmentSheet loanId={loanId} k={loanK} bind:open={loanOpen} />
<PayRecurringSheet {ruleId} date={ruleDate} bind:open={ruleOpen} />

<style>
  .due {
    display: flex;
    align-items: center;
    padding-right: var(--space-2);
  }
  .due--full {
    flex-direction: column;
    align-items: stretch;
    padding: var(--space-1) var(--space-2) var(--space-2) 0;
  }
  .due + .due {
    border-top: var(--border-width) solid var(--color-border);
  }
  .due__main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--space-3);
    min-height: var(--bd-row-min);
    padding: var(--space-2) var(--space-4);
    color: inherit;
    text-decoration: none;
    background: none;
    border: 0;
    text-align: left;
    cursor: pointer;
  }
  .due__act {
    flex: none;
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: var(--space-1);
    padding: 0 var(--space-2);
  }
  .due__late {
    color: var(--color-error-text);
  }
</style>
