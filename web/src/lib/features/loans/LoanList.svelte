<script lang="ts">
  import { base } from '$app/paths';
  import Meter from '$lib/ui/Meter.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import LoanForm from './LoanForm.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { loanSchedule, balance } from '$lib/stores/selectors';
  import { nextUnpaid } from '$lib/actions/loan';
  import { formatMoney, formatDate } from '$lib/i18n/format';
  import type { Loan } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let formOpen = $state(false);
  const payable = $derived(ledger.loans.filter((l) => l.direction === 'payable'));
  const receivable = $derived(ledger.loans.filter((l) => l.direction === 'receivable'));

  function info(l: Loan) {
    const remaining = Math.abs(balance(l.account_id));
    const next = nextUnpaid(loanSchedule(l.id)) as { k: number; status: string; dueDate?: string; instalment?: number } | undefined;
    const rows = loanSchedule(l.id) as { k: number; status: string; dueDate: string; instalment: number }[];
    const nx = rows.find((r) => r.status !== 'lunas' && r.status !== 'sebelum_dicatat');
    return { remaining, ratio: l.principal > 0 ? Math.max(0, Math.min(1, 1 - remaining / l.principal)) : 0, next: nx ?? (next as never), closed: !!l.closed_at || remaining === 0 };
  }
  const label = (s: string) => ({ telat: t('Telat', 'Overdue'), segera: t('Segera', 'Due soon'), akan_datang: t('Akan datang', 'Upcoming') })[s] ?? s;
  const tone = (s: string) => (s === 'telat' ? 'error' : s === 'segera' ? 'warning' : 'neutral') as 'error' | 'warning' | 'neutral';
</script>

{#snippet group(title: string, list: Loan[])}
  {#if list.length}
    <section aria-label={title}>
      <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{title}</h2>
      <div class="bd-card">
        {#each list as l (l.id)}
          {@const i = info(l)}
          <a class="bd-item ll__row" href="{base}/pinjaman/{l.id}">
            <Disc icon="hand-coins" colour={l.direction === 'payable' ? 'cat-6' : 'cat-2'} />
            <span class="bd-item__body" style="gap:6px">
              <span class="ll__top">
                <span class="ll__name"><span class="bd-item__title">{l.counterparty}</span>{#if i.closed}<Badge tone="success">{t('Lunas', 'Paid off')}</Badge>{:else if i.next}<Badge tone={tone(i.next.status)}>{label(i.next.status)}</Badge>{/if}</span>
                <strong class="bd-num">{formatMoney(i.remaining, 'IDR')}</strong>
              </span>
              <Meter value={i.ratio} max={1} status={i.closed ? 'ok' : 'accent'} label={t('Sudah terbayar ' + Math.round(i.ratio * 100) + ' persen', Math.round(i.ratio * 100) + '% paid off')} />
              <span class="ll__top">
                <span class="bd-item__sub bd-num">
                  {#if i.closed}{t('Lunas', 'Paid off')}{:else if i.next}{t('Cicilan berikut', 'Next instalment')} {formatDate(i.next.dueDate, { short: true })} · {formatMoney(i.next.instalment, 'IDR')}{:else}{t('Tanpa jadwal', 'No schedule')}{/if}
                </span>
                {#if i.closed}<Badge tone="success">{t('Lunas', 'Paid off')}</Badge>{:else if i.next}<Badge tone={tone(i.next.status)}>{label(i.next.status)}</Badge>{/if}
              </span>
            </span>
            <Icon name="chevron-right" size="sm" class="bd-item__chev" />
          </a>
        {/each}
      </div>
    </section>
  {/if}
{/snippet}

{#if ledger.loans.length === 0}
  <EmptyState icon="hand-coins" title={t('Tidak ada hutang atau piutang', 'No debts or receivables')} body={t('Catat pinjaman supaya cicilan muncul tepat waktu.', 'Record loans so instalments show up on time.')} actionLabel={t('Tambah pinjaman', 'Add loan')} onaction={() => (formOpen = true)} />
{:else}
  <div class="bd-page">
    {@render group(t('Hutang', 'Debts'), payable)}
    {@render group(t('Piutang', 'Receivables'), receivable)}
    <Button icon="plus" onclick={() => (formOpen = true)}>{t('Tambah pinjaman', 'Add loan')}</Button>
  </div>
{/if}
<LoanForm bind:open={formOpen} />

<style>
  .ll__row {
    padding-top: var(--space-3);
    padding-bottom: var(--space-3);
  }
  .ll__name {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }
  .ll__top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
  }
</style>