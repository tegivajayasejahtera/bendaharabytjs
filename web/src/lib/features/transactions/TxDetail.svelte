<script lang="ts">
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import CountUp from '$lib/ui/CountUp.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import TxRow from './TxRow.svelte';
  import { featureComponent } from '$lib/features/registry';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { formatMoney, formatDate, formatDateRel } from '$lib/i18n/format';
  import { TX_KIND_LABEL } from '$lib/i18n/strings';
  import { deleteTxWithUndo, duplicateTx, childrenOf } from '$lib/actions/tx';
  import { session } from '$lib/stores/session.svelte';
  import { accountName, categoryPath, memberName, txTitle } from './labels';
  import { t } from '$lib/i18n/lang.svelte';

  let { id }: { id: string } = $props();
  const tx = $derived(ledger.get('transactions', id));
  const ReceiptStrip = $derived(featureComponent('receipts', 'ReceiptStrip'));
  const kids = $derived(tx ? childrenOf(tx.id) : []);
  const parent = $derived(tx?.parent_id ? ledger.get('transactions', tx.parent_id) : undefined);
  const tags = $derived(tx ? ledger.tags.filter((tg) => tx.tag_ids.includes(tg.id)) : []);
  let confirm = $state(false);
  function txKindLabel(k: keyof typeof TX_KIND_LABEL): string {
    const en: Record<string, string> = { expense: 'Expense', income: 'Income', transfer: 'Transfer', adjustment: 'Balance adjustment' };
    return t(TX_KIND_LABEL[k], en[k] ?? TX_KIND_LABEL[k]);
  }

  const cat = $derived(tx?.category_id ? ledger.category(tx.category_id) : undefined);
  const when = $derived(tx ? new Date(tx.created_at) : null);
  const stamp = $derived(
    when ? formatDate(when.toISOString().slice(0, 10)) + ', ' + when.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: session.tz }).replace(':', '.') : ''
  );

  async function del() {
    if (!tx) return;
    await deleteTxWithUndo(tx.id);
    if (history.length > 1 && ui.navCount > 1) history.back();
    else void goto(base + '/riwayat');
  }
  const link = $derived(tx?.loan_id ? { href: '/pinjaman/' + tx.loan_id, label: t('Cicilan pinjaman ke-', 'Loan instalment #') + tx.instalment_no } : tx?.goal_id ? { href: '/tujuan/' + tx.goal_id, label: t('Setoran target tabungan', 'Savings goal deposit') } : tx?.recurring_id ? { href: '/tagihan', label: t('Tagihan rutin ', 'Recurring bill ') + formatDate(tx.occurrence_date ?? tx.date) } : null);
</script>

<BackHeader title={t('Detail transaksi', 'Transaction details')} back="/riwayat" />

{#if !tx}
  <EmptyState icon="receipt" title={t('Transaksi tidak ditemukan', 'Transaction not found')} body={t('Transaksi ini mungkin sudah dihapus di perangkat lain.', 'It may have been deleted on another device.')} actionLabel={t('Ke Riwayat', 'Go to History')} href={base + '/riwayat'} />
{:else}
  <div class="bd-page">
    <div class="hero">
      <Disc size="lg" icon={tx.kind === 'transfer' ? 'arrow-right-left' : tx.kind === 'adjustment' ? 'settings' : (cat?.icon ?? 'circle-ellipsis')} colour={tx.kind === 'transfer' || tx.kind === 'adjustment' ? 'cat-0' : (cat?.colour ?? 'cat-0')} />
      <Badge tone={tx.kind === 'income' ? 'success' : tx.kind === 'expense' ? 'neutral' : 'accent'}>{txKindLabel(tx.kind)}</Badge>
      <div class="bd-hero-num" data-testid="detail-amount">
        <CountUp value={tx.amount} format={(n) => formatMoney(tx.kind === 'expense' ? -n : n, tx.currency, { sign: tx.kind === 'income' || tx.kind === 'adjustment' })} />
      </div>
      <div class="bd-muted">{txTitle(tx)}</div>
      {#if tx.currency !== 'IDR'}<div class="bd-caption">{formatMoney(tx.base_amount, 'IDR')} · {t('kurs', 'rate')} {String(tx.rate_to_base).replace('.', ',')}</div>{/if}
      {#if tx.orig_currency && tx.orig_amount}<div class="bd-caption">{t('Dibayar', 'Paid')} {formatMoney(tx.orig_amount, tx.orig_currency)}</div>{/if}
    </div>

    <div class="bd-card">
      <dl class="facts">
        <dt>{t('Tanggal', 'Date')}</dt><dd>{formatDate(tx.date, { weekday: true })} <span class="bd-muted">({formatDateRel(tx.date, session.today)})</span></dd>
        <dt>{tx.kind === 'transfer' ? t('Dompet sumber', 'From account') : t('Dompet', 'Account')}</dt><dd>{accountName(tx.account_id)}</dd>
        {#if tx.to_account_id}<dt>{t('Dompet tujuan', 'To account')}</dt><dd>{accountName(tx.to_account_id)}{#if tx.to_amount && tx.to_amount !== tx.amount}<span class="bd-muted"> · {formatMoney(tx.to_amount, ledger.account(tx.to_account_id)?.currency ?? 'IDR')}</span>{/if}</dd>{/if}
        {#if tx.category_id}<dt>{t('Kategori', 'Category')}</dt><dd>{categoryPath(tx.category_id)}</dd>{/if}
        <dt>{t('Oleh', 'By')}</dt><dd>{memberName(tx.member_id)}</dd>
        <dt>{t('Dicatat oleh', 'Recorded by')}</dt><dd>{memberName(tx.created_by)} · {stamp}</dd>
        {#if tx.note}<dt>{t('Catatan', 'Note')}</dt><dd>{tx.note}</dd>{/if}
        {#if tags.length}<dt>{t('Tag', 'Tags')}</dt><dd class="bd-row" style="flex-wrap:wrap;gap:var(--space-1)">{#each tags as tag (tag.id)}<Badge tone="accent">{tag.name}</Badge>{/each}</dd>{/if}
        {#if link}<dt>{t('Terkait', 'Related')}</dt><dd><a class="bd-link" href={base + link.href}>{link.label}</a></dd>{/if}
        {#if parent}<dt>{t('Bagian dari', 'Part of')}</dt><dd><a class="bd-link" href={base + '/transaksi/' + parent.id}>{txTitle(parent)}</a></dd>{/if}
      </dl>
    </div>

    {#if ReceiptStrip}
      <ReceiptStrip txId={tx.id} editable={true} />
    {/if}

    {#if kids.length}
      <div>
        <h3 class="bd-section-title" style="font-size:var(--text-body-size);margin-bottom:var(--space-2)">{t('Biaya terkait', 'Related costs')}</h3>
        <div class="bd-card">{#each kids as k (k.id)}<TxRow tx={k} swipe={false} />{/each}</div>
      </div>
    {/if}

    <div class="bd-grid-3" style="grid-template-columns:1fr 1fr 1fr">
      {#if tx.kind !== 'adjustment'}
        <Button variant="secondary" icon="edit" onclick={() => ui.openAdd({ mode: 'edit', txId: tx.id })}>{t('Ubah', 'Edit')}</Button>
        <Button variant="secondary" icon="repeat" onclick={() => duplicateTx(tx.id)}>{t('Salin transaksi ke hari ini', 'Repeat')}</Button>
      {/if}
      <Button variant="ghost" icon="trash" class="danger-text" onclick={() => (confirm = true)}>{t('Hapus', 'Delete')}</Button>
    </div>
  </div>
  <ConfirmDialog bind:open={confirm} title={t('Hapus transaksi?', 'Delete transaction?')} message={t('Transaksi ini akan dihapus dari semua perangkat. Kamu punya 5 detik untuk mengurungkan penghapusan.', 'This transaction will be deleted on all devices. You can still undo it for 5 seconds.')} confirmLabel={t('Hapus transaksi', 'Delete')} danger onconfirm={del} />
{/if}

<style>
  .hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-4) 0;
    text-align: center;
  }
  .facts {
    display: grid;
    grid-template-columns: 110px 1fr;
    margin: 0;
  }
  .facts dt,
  .facts dd {
    margin: 0;
    padding: var(--space-3) var(--space-4);
    border-top: var(--border-width) solid var(--color-border);
  }
  .facts dt {
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
  }
  .facts dt:first-of-type,
  .facts dt:first-of-type + dd {
    border-top: 0;
  }
  .facts :global(a) {
    display: inline-flex;
    align-items: center;
    min-height: var(--bd-touch);
  }
  :global(.danger-text) {
    color: var(--color-error-text);
  }
</style>
