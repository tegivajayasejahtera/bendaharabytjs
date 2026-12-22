<script lang="ts">
  import { base } from '$app/paths';
  import CountUp from '$lib/ui/CountUp.svelte';
  import Meter from '$lib/ui/Meter.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import AccountAvatar from '$lib/ui/AccountAvatar.svelte';
  import TxRow from '$lib/features/transactions/TxRow.svelte';
  import PayCardSheet from './PayCardSheet.svelte';
  import StatementOverrideDialog from './StatementOverrideDialog.svelte';
  import { statementHistory, groupStatementHistory } from './history';
  import { groupCards, groupLabel } from './group';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { cardBill, cardGroupBill } from '$lib/stores/selectors';
  import { formatMoney, formatDate, daysBetween } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  let { accountId }: { accountId: string } = $props();
  const card = $derived(ledger.get('accounts', accountId));
  const bill = $derived(cardBill(accountId));
  // Shared-limit pool (migration 003): two or more cards with the same non-empty limit_group.
  const gcards = $derived(groupCards(accountId));
  const grouped = $derived(gcards.length > 1);
  const gbill = $derived(grouped ? cardGroupBill(accountId) : null);
  const gLabel = $derived(groupLabel(card?.limit_group));
  const cur = $derived(card?.currency ?? 'IDR');
  let payOpen = $state(false);
  let ovOpen = $state(false);
  let ovCard = $state('');

  const lastClose = $derived(grouped ? (gbill?.lastClose ?? null) : (bill?.lastClose ?? null));
  const groupIds = $derived(grouped ? gcards.map((c) => c.id) : []);
  const groupIdSet = $derived(new Set(groupIds));
  const unbilled = $derived(
    lastClose !== undefined
      ? ledger.transactions.filter((t) =>
          (grouped ? groupIdSet.has(t.account_id) : t.account_id === accountId) &&
          (t.kind === 'expense' || t.kind === 'transfer') &&
          t.date > (lastClose ?? '0000-00-00') &&
          t.date <= session.today
        )
      : []
  );
  const unbilledTotal = $derived(unbilled.reduce((s, t) => s + t.amount, 0));
  const hist = $derived(
    card && bill
      ? grouped
        ? groupStatementHistory(gcards, ledger.transactions, ledger.cardStatements, gbill?.lastClose ?? null, session.today, 6)
        : statementHistory(card, ledger.transactions, ledger.cardStatements, bill.lastClose, session.today, 6)
      : []
  );
  const used = $derived(grouped ? (gbill?.used ?? 0) : card?.credit_limit != null && bill?.available != null ? Math.max(0, card.credit_limit - bill.available) : 0);
  const limit = $derived(grouped ? (gbill?.limit ?? 0) : (card?.credit_limit ?? 0));
  const available = $derived(grouped ? (gbill?.available ?? 0) : (bill?.available ?? 0));
  const dueDate = $derived(grouped ? (gbill?.dueDate ?? null) : (bill?.dueDate ?? null));
  const dueText = $derived.by(() => {
    if (!dueDate) return '';
    const n = daysBetween(session.today, dueDate);
    return t(
      'Jatuh tempo ' + formatDate(dueDate, { weekday: true }) + ' · ' + (n < 0 ? 'telat ' + -n + ' hari' : n === 0 ? 'hari ini' : n + ' hari lagi'),
      'Due ' + formatDate(dueDate, { weekday: true }) + ' · ' + (n < 0 ? -n + (n === -1 ? ' day overdue' : ' days overdue') : n === 0 ? 'today' : n + (n === 1 ? ' day left' : ' days left'))
    );
  });
  const tone = (s: string) => (s === 'lunas' ? 'success' : s === 'telat' ? 'error' : 'warning');
  const label = (s: string) => (s === 'lunas' ? t('Lunas', 'Paid') : s === 'telat' ? t('Telat', 'Overdue') : s === 'belum' ? t('Belum lunas', 'Unpaid') : s === 'belum_lunas' ? t('Belum lunas', 'Outstanding') : t('Belum ada tagihan', 'No bill yet'));
  const shownStatus = $derived(grouped ? (gbill?.status ?? 'tanpa_tagihan') : (bill?.status ?? 'tanpa_tagihan'));
  const shownAmount = $derived(grouped ? (gbill?.statementAmount ?? 0) : (bill?.statementAmount ?? 0));
  const shownOutstanding = $derived(grouped ? (gbill?.outstanding ?? 0) : (bill?.outstanding ?? 0));
  const shownPaid = $derived(grouped ? (gbill?.paid ?? 0) : (bill?.paid ?? 0));
  const meterStatus = $derived(limit > 0 && used / limit > 0.9 ? 'over' : limit > 0 && used / limit > 0.7 ? 'warn' : 'ok');

  function openOverride(id: string) {
    ovCard = id;
    ovOpen = true;
  }
</script>

{#if !card || card.kind !== 'credit_card' || !bill}
  <EmptyState icon="credit-card" title={t('Bukan kartu kredit', 'Not a credit card')} body={t('Tagihan hanya tersedia untuk kartu kredit.', 'Bills are only available for credit card accounts.')} actionLabel={t('Ke daftar dompet', 'Go to account list')} href="{base}/akun" />
{:else}
  <div class="bd-page">
    {#if grouped && gbill}
      <section class="cb__hero" aria-label={t('Tagihan gabungan ', 'Combined bill ') + (gLabel || t('kartu', 'card'))} data-testid="group-bill">
        <div class="cb__top">
          <span class="bd-caption">{t('Tagihan gabungan', 'Combined bill')} {gLabel}</span>
          <Badge tone={tone(shownStatus)}>{label(shownStatus)}</Badge>
        </div>
        <span class="bd-caption">{t('Total tagihan', 'Total bill')}</span>
        <CountUp class="bd-hero-num" value={shownAmount} format={(n) => formatMoney(n, cur)} />
        {#if dueText}<span class="bd-muted" style="font-size:var(--text-sm-size)">{dueText}</span>{/if}
        <div class="cb__grid cb__grid--4">
          <div><span class="bd-caption">{t('Terpakai', 'Used')}</span><strong class="bd-num">{formatMoney(used, cur)}</strong></div>
          <div><span class="bd-caption">{t('Sisa limit', 'Available limit')}</span><strong class="bd-num">{formatMoney(Math.max(0, available), cur)}</strong></div>
          <div><span class="bd-caption">{t('Sudah dibayar', 'Paid')}</span><strong class="bd-num">{formatMoney(shownPaid, cur)}</strong></div>
          <div><span class="bd-caption">{t('Sisa tagihan', 'Outstanding')}</span><strong class="bd-num">{formatMoney(shownOutstanding, cur)}</strong></div>
        </div>
        {#if gbill.carried > 0}
          <p class="cb__carried bd-num" data-testid="group-carried">
            {t('Tagihan berikutnya mencakup sisa tagihan sebesar', 'Unpaid remainder')} {formatMoney(gbill.carried, cur)}{t('.', ' carried to the next bill.')}
          </p>
        {/if}
      </section>

      <section aria-label={t('Limit bersama', 'Shared limit')}>
        <Meter value={used} max={limit || 1} status={meterStatus} label={t('Pemakaian limit bersama', 'Shared limit usage')} />
        <p class="bd-muted bd-num" style="margin:var(--space-2) 0 0;font-size:var(--text-sm-size)">
          {t('Limit', 'Limit')} {formatMoney(limit, cur)} · {t('terpakai', 'used')} {formatMoney(used, cur)} · {t('sisa limit', 'available')} {formatMoney(Math.max(0, available), cur)}
        </p>
        {#if available < 0}<div style="margin-top:var(--space-2)"><Badge tone="error">{t('Melebihi limit bersama', 'Over shared limit')}</Badge></div>{/if}
      </section>
    {:else}
      <section class="cb__hero" aria-label={t('Tagihan ' + card.name, 'Bill ' + card.name)}>
        <div class="cb__top">
          <span class="bd-caption">{card.name} · {t('Tagihan', 'Bill')}</span>
          <Badge tone={tone(bill.status)}>{label(bill.status)}</Badge>
        </div>
        <CountUp class="bd-hero-num" value={bill.statementAmount} format={(n) => formatMoney(n, cur)} />
        {#if dueText}<span class="bd-muted" style="font-size:var(--text-sm-size)">{dueText}</span>{/if}
        <div class="cb__grid">
          <div><span class="bd-caption">{t('Pembayaran minimum', 'Minimum')}</span><strong class="bd-num">{formatMoney(bill.minPayment, cur)}</strong></div>
          <div><span class="bd-caption">{t('Sudah dibayar', 'Paid')}</span><strong class="bd-num">{formatMoney(bill.paid, cur)}</strong></div>
          <div><span class="bd-caption">{t('Sisa tagihan', 'Outstanding')}</span><strong class="bd-num">{formatMoney(bill.outstanding, cur)}</strong></div>
        </div>
      </section>

      {#if card.credit_limit}
        <section aria-label={t('Limit kartu', 'Card limit')}>
          <Meter value={used} max={card.credit_limit} status={meterStatus} label={t('Pemakaian limit', 'Limit usage')} />
          <p class="bd-muted bd-num" style="margin:var(--space-2) 0 0;font-size:var(--text-sm-size)">
            {t('Terpakai', 'Used')} {formatMoney(used, cur)} {t('dari', 'of')} {formatMoney(card.credit_limit, cur)} · {t('tersedia', 'available')} {formatMoney(Math.max(0, available), cur)}
          </p>
        </section>
      {/if}
    {/if}

    <div class="cb__actions">
      <Button variant="primary" size="lg" block disabled={shownOutstanding <= 0} onclick={() => (payOpen = true)}>{t('Bayar tagihan', 'Pay bill')}</Button>
      {#if !grouped}<Button block onclick={() => openOverride(accountId)}>{t('Catat tagihan dari bank', 'Record bank statement')}</Button>{/if}
    </div>

    {#if grouped && gbill}
      <section aria-label={t('Rincian per kartu', 'Breakdown per card')}>
        <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Rincian per kartu', 'Breakdown per card')}</h2>
        <div class="bd-card" data-testid="group-per-card">
          {#each gbill.perCard as p (p.account_id)}
            <div class="cb__prow">
              <AccountAvatar id={p.account_id} />
              <span class="cb__pbody">
                <span class="bd-item__title">{p.name}</span>
                <span class="bd-item__sub bd-num">{t('Tagihan', 'Bill')} {formatMoney(p.statementAmount, cur)} · {t('dipakai', 'used')} {formatMoney(p.used, cur)}</span>
                <span class="bd-item__sub bd-num">{t('Dibayar', 'Paid')} {formatMoney(p.paid, cur)}</span>
              </span>
              <Button size="sm" variant="ghost" onclick={() => openOverride(p.account_id)}>{t('Catat tagihan', 'Record')}</Button>
            </div>
          {/each}
        </div>
        <p class="bd-muted" style="margin:var(--space-2) 0 0;font-size:var(--text-sm-size)">
          {t('Saat mencatat pembayaran gabungan, Bendahara mencatat 1 transfer untuk tiap kartu yang masih punya sisa tagihan.', 'One combined payment is recorded as one transfer per card that still has an outstanding bill.')}
        </p>
      </section>
    {/if}

    <section aria-label={t('Belum ditagih', 'Not billed yet')}>
      <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Belum ditagih', 'Not billed yet')}</h2>
      {#if unbilled.length}
        <div class="bd-card">{#each unbilled as tx (tx.id)}<TxRow tx={tx} swipe={false} />{/each}</div>
        <p class="bd-muted bd-num" style="margin:var(--space-2) 0 0;font-size:var(--text-sm-size)">{t('Total berjalan', 'Running total')} {formatMoney(unbilledTotal, cur)}</p>
      {:else}
        <p class="bd-muted" style="margin:0">{t('Belum ada pemakaian kartu setelah tanggal cetak tagihan terakhir.', 'No spending since the last statement date.')}</p>
      {/if}
    </section>

    <section aria-label={t('Riwayat tagihan', 'Bill history')}>
      <h2 class="bd-section-title" style="margin-bottom:var(--space-2)">{t('Riwayat tagihan', 'Bill history')}</h2>
      {#if hist.length}
        <div class="bd-card" data-testid="statement-history">
          {#each hist as h (h.periodEnd)}
            <div class="cb__hrow">
              <span class="cb__hbody">
                <span class="bd-item__title">{t('Tagihan dicetak', 'Statement')} {formatDate(h.periodEnd)}</span>
                <span class="bd-item__sub bd-num">{t('Dibayar', 'Paid')} {formatMoney(h.paid, cur)}</span>
              </span>
              <span class="cb__hside">
                <span class="bd-num" style="font-weight:600">{formatMoney(h.amount, cur)}</span>
                <Badge tone={tone(h.status)}>{label(h.status)}</Badge>
              </span>
            </div>
          {/each}
        </div>
      {:else}
        <p class="bd-muted" style="margin:0">{t('Riwayat tagihan muncul setelah kartu dipakai.', 'Bill history appears once the card is used.')}</p>
      {/if}
    </section>
  </div>
  <PayCardSheet {accountId} groupIds={grouped ? groupIds : undefined} bind:open={payOpen} />
  <StatementOverrideDialog accountId={ovCard || accountId} bind:open={ovOpen} />
{/if}

<style>
  .cb__hero {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .cb__top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .cb__grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--space-3);
    margin-top: var(--space-3);
    padding-top: var(--space-3);
    border-top: var(--border-width) solid var(--color-border);
  }
  .cb__grid--4 {
    grid-template-columns: repeat(2, 1fr);
  }
  .cb__grid div {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .cb__grid strong {
    font-size: var(--text-sm-size);
    font-weight: 600;
  }
  .cb__carried {
    margin: var(--space-2) 0 0;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    background: var(--color-warning-subtle, var(--color-accent-subtle));
    font-size: var(--text-sm-size);
    color: var(--color-text);
  }
  .cb__actions {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .cb__prow {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    min-height: var(--bd-touch);
  }
  .cb__prow + .cb__prow {
    border-top: var(--border-width) solid var(--color-border);
  }
  .cb__pbody {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }
  .cb__pbody .bd-item__title,
  .cb__pbody .bd-item__sub {
    overflow: visible;
    text-overflow: clip;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .cb__prow :global(.bd-btn) {
    min-height: var(--bd-touch);
    margin-top: 2px;
    flex: 0 0 auto;
  }
  .cb__hrow {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    min-height: var(--bd-touch);
  }
  .cb__hrow + .cb__hrow {
    border-top: var(--border-width) solid var(--color-border);
  }
  .cb__hbody {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }
  .cb__hbody .bd-item__title,
  .cb__hbody .bd-item__sub {
    overflow: visible;
    text-overflow: clip;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .cb__hside {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    flex: 0 0 auto;
  }
</style>
