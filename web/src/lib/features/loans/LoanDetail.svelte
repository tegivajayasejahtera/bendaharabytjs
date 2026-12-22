<script lang="ts">
  import { base } from '$app/paths';
  import CountUp from '$lib/ui/CountUp.svelte';
  import Meter from '$lib/ui/Meter.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import Schedule from './Schedule.svelte';
  import LoanForm from './LoanForm.svelte';
  import PayInstalmentSheet from './PayInstalmentSheet.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { loanSchedule, balance } from '$lib/stores/selectors';
  import { closeLoan, nextUnpaid } from '$lib/actions/loan';
  import { LOAN_METHOD_LABEL } from '$lib/i18n/strings';
  import { formatMoney, formatDate } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  let { loanId }: { loanId: string } = $props();
  function methodLabel(m: keyof typeof LOAN_METHOD_LABEL): string {
    const en: Record<string, string> = { annuity: 'Annuity', flat: 'Flat interest', none: 'Interest-free' };
    return t(LOAN_METHOD_LABEL[m], en[m] ?? LOAN_METHOD_LABEL[m]);
  }
  const loan = $derived(ledger.get('loans', loanId));
  const rows = $derived(loanSchedule(loanId));
  const remaining = $derived(loan ? Math.abs(balance(loan.account_id)) : 0);
  const next = $derived(nextUnpaid(rows));
  const paid = $derived(loan && loan.principal > 0 ? Math.max(0, Math.min(1, 1 - remaining / loan.principal)) : 0);
  const payable = $derived(loan?.direction !== 'receivable');
  let payOpen = $state(false);
  let payK = $state<number | null>(null);
  let formOpen = $state(false);
  let confirmClose = $state(false);
  function pay(k: number | null) {
    payK = k;
    payOpen = true;
  }
</script>

{#if !loan}
  <EmptyState icon="hand-coins" title={t('Pinjaman tidak ditemukan', 'Loan not found')} body={t('Pinjaman ini mungkin sudah dihapus.', 'This loan may have been deleted.')} actionLabel={t('Ke daftar pinjaman', 'Go to loan list')} href="{base}/pinjaman" />
{:else}
  <div class="bd-page">
    <section class="ld__hero">
      <span class="bd-caption">{loan.counterparty} · {payable ? t('Sisa utang', 'Remaining debt') : t('Sisa piutang', 'Remaining receivable')}</span>
      <CountUp class="bd-hero-num" value={remaining} format={(n) => formatMoney(n, 'IDR')} />
      <Meter value={paid} max={1} status={remaining === 0 ? 'ok' : 'accent'} label={t('Sudah terbayar', 'Paid off')} />
      <span class="bd-muted bd-num" style="font-size:var(--text-sm-size)">{t('Terbayar', 'Paid')} {Math.round(paid * 100)}% {t('dari', 'of')} {formatMoney(loan.principal, 'IDR')}</span>
      {#if loan.closed_at}<div><Badge tone="success">{t('Lunas', 'Paid off')}</Badge></div>{/if}
    </section>

    {#if !loan.closed_at}
      <div class="ld__actions">
        {#if next}
          <Button variant="primary" size="lg" block onclick={() => pay(next.k)}>{payable ? t('Bayar', 'Pay') : t('Catat', 'Record')} {t('cicilan ke-', 'instalment #')}{next.k}</Button>
        {/if}
        {#if remaining > 0}<Button block onclick={() => pay(null)}>{t('Catat pembayaran di luar jadwal', 'Pay outside the schedule')}</Button>{/if}
        {#if remaining === 0}<Button variant="primary" block onclick={() => (confirmClose = true)}>{t('Tandai lunas', 'Mark paid off')}</Button>{/if}
      </div>
    {/if}

    <section aria-label={t('Rincian', 'Details')}>
      <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Rincian', 'Details')}</h2>
      <dl class="ld__facts bd-card bd-card--pad">
        <div><dt>{t('Pokok', 'Principal')}</dt><dd class="bd-num">{formatMoney(loan.principal, 'IDR')}</dd></div>
        <div><dt>{t('Bunga', 'Interest')}</dt><dd class="bd-num">{loan.method === 'none' ? t('Tanpa bunga', 'Interest-free') : loan.annual_rate + t('% per tahun', '% per year')}</dd></div>
        <div><dt>{t('Metode', 'Method')}</dt><dd>{methodLabel(loan.method)}</dd></div>
        <div><dt>{t('Jangka waktu', 'Term')}</dt><dd class="bd-num">{rows.length} {t('bulan', 'months')}</dd></div>
        <div><dt>{t('Cicilan', 'Instalment')}</dt><dd class="bd-num">{rows[0] ? formatMoney(rows[0].instalment, 'IDR') : '-'}</dd></div>
        <div><dt>{t('Jatuh tempo', 'Due date')}</dt><dd>{t('Tanggal', 'Every month on day')} {loan.due_day}{t(' setiap bulan', '')}</dd></div>
        <div><dt>{t('Mulai', 'Start')}</dt><dd>{formatDate(loan.start_date)}</dd></div>
      </dl>
      <div style="margin-top:var(--space-2)"><Button size="sm" variant="ghost" icon="edit" onclick={() => (formOpen = true)}>{t('Ubah', 'Edit')}</Button></div>
    </section>

    <section aria-label={t('Jadwal', 'Schedule')}>
      <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Jadwal', 'Schedule')}</h2>
      <Schedule {rows} onpay={(k) => pay(k)} />
    </section>
  </div>
  <PayInstalmentSheet loanId={loan.id} k={payK} bind:open={payOpen} />
  <LoanForm loanId={loan.id} bind:open={formOpen} />
  <ConfirmDialog bind:open={confirmClose} title={t('Tandai lunas?', 'Mark as paid off?')} message={t('Pinjaman ' + loan.counterparty + ' akan ditandai lunas.', 'Loan with ' + loan.counterparty + ' will be marked finished.')} confirmLabel={t('Tandai lunas', 'Mark paid off')} onconfirm={() => closeLoan(loan)} />
{/if}

<style>
  .ld__hero {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .ld__actions {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .ld__facts {
    margin: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-3);
  }
  .ld__facts div {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .ld__facts dt {
    font-size: var(--text-caption-size);
    color: var(--color-text-muted);
  }
  .ld__facts dd {
    margin: 0;
    font-size: var(--text-sm-size);
    font-weight: 500;
  }
</style>
