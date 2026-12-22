<script lang="ts">
  import Disc from '$lib/ui/Disc.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import DueList from '$lib/features/dashboard/DueList.svelte';
  import RecurringForm from './RecurringForm.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { dueList } from '$lib/stores/selectors';
  import { describeRule, nextOccurrence, periodStatus } from './schedule';
  import { setRecurringActive } from '$lib/actions/recurring';
  import { formatMoney, formatDate } from '$lib/i18n/format';
  import type { RecurringKind } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let formOpen = $state(false);
  let editId = $state<string | null>(null);
  let preset = $state<{ name?: string; kind?: RecurringKind } | undefined>();
  const rules = $derived(ledger.recurring);
  const hasDue = $derived(dueList(session.today, 7).length > 0);
  function add(p?: { name?: string; kind?: RecurringKind }) {
    editId = null;
    preset = p;
    formOpen = true;
  }
  function edit(id: string) {
    editId = id;
    preset = undefined;
    formOpen = true;
  }
  const QUICK = $derived([{ name: t('Listrik', 'Electricity'), kind: 'expense' }, { name: t('Air', 'Water'), kind: 'expense' }, { name: t('Internet', 'Internet'), kind: 'expense' }, { name: t('Gaji', 'Salary'), kind: 'income' }] as const);
</script>

{#if rules.length === 0}
  <EmptyState icon="calendar" title={t('Belum ada tagihan rutin', 'No recurring bills yet')} body={t('Jadwalkan tagihan seperti listrik, internet, atau cicilan sekali saja. Tagihan akan muncul setiap jatuh tempo.', 'Electricity, internet, instalments: record once and they appear each due date.')} actionLabel={t('Tambah tagihan', 'Add bill')} onaction={() => add()} />
  <div class="rl__quick" aria-label={t('Pilihan cepat', 'Quick options')}>
    {#each QUICK as q (q.name)}<button type="button" class="bd-chip" onclick={() => add({ name: q.name, kind: q.kind })}>{q.name}</button>{/each}
  </div>
{:else}
  <div class="bd-page">
    <section aria-label={t('Perlu dibayar', 'Due to pay')}>
      <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Perlu dibayar', 'Due to pay')}</h2>
      {#if hasDue}
        <DueList days={7} full />
      {:else}
        <p class="bd-muted" style="margin:0">{t('Tidak ada tagihan yang jatuh tempo dalam 7 hari ke depan.', 'No bills are due in the next 7 days.')}</p>
      {/if}
    </section>

    <section aria-label={t('Semua jadwal', 'All schedules')}>
      <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Semua jadwal', 'All schedules')}</h2>
      <div class="bd-card" data-testid="recurring-list">
        {#each rules as r (r.id)}
          {@const st = periodStatus(r, session.today, ledger.transactions)}
          {@const nx = nextOccurrence(r, session.today, ledger.transactions)}
          {@const cat = ledger.category(r.category_id)}
          <button type="button" class="bd-item rl__row" onclick={() => edit(r.id)} style={r.active ? '' : 'opacity:.6'}>
            <Disc icon={r.kind === 'transfer' ? 'arrow-right-left' : (cat?.icon ?? 'receipt')} colour={r.kind === 'transfer' ? 'cat-0' : (cat?.colour ?? 'cat-4')} />
            <span class="bd-item__body">
              <span class="bd-item__title">{r.name}</span>
              <span class="bd-item__sub">{describeRule(r)}</span>
              <span class="bd-item__sub">{nx ? t('Jadwal berikutnya: ', 'Next ') + formatDate(nx) : t('Tidak ada jadwal berikutnya', 'No upcoming schedule')}</span>
            </span>
            <span class="rl__right">
              <span class="bd-item__value bd-num">{formatMoney(r.amount, ledger.account(r.account_id)?.currency ?? 'IDR')}</span>
              {#if !r.active}<Badge>{t('Nonaktif', 'Inactive')}</Badge>
              {:else if st === 'telat'}<Badge tone="error">{t('Lewat jatuh tempo', 'Overdue')}</Badge>
              {:else if st === 'belum'}<Badge tone="warning">{t('Belum selesai', 'Unpaid')}</Badge>
              {:else if st === 'lunas'}<Badge tone="success">{t('Selesai', 'Paid')}</Badge>{/if}
            </span>
          </button>
        {/each}
      </div>
    </section>
    <Button icon="plus" onclick={() => add()}>{t('Tambah tagihan', 'Add bill')}</Button>
  </div>
{/if}

<RecurringForm ruleId={editId} {preset} bind:open={formOpen} />

<style>
  .rl__right {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
  }
  .rl__quick {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    justify-content: center;
  }
  .rl__row {
    padding-top: var(--space-3);
    padding-bottom: var(--space-3);
  }
</style>
