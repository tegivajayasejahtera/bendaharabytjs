<script lang="ts">
  import { base } from '$app/paths';
  import BackHeader from '$lib/ui/BackHeader.svelte';
  import IconButton from '$lib/ui/IconButton.svelte';
  import Button from '$lib/ui/Button.svelte';
  import CountUp from '$lib/ui/CountUp.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import AccountAvatar from '$lib/ui/AccountAvatar.svelte';
  import Disc from '$lib/ui/Disc.svelte';
  import PullToRefresh from '$lib/ui/PullToRefresh.svelte';
  import AccountForm from './AccountForm.svelte';
  import ReconcileDialog from './ReconcileDialog.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { balance } from '$lib/stores/selectors';
  import { formatMoney, formatDate } from '$lib/i18n/format';
  import { sync } from '$lib/sync/engine';
  import { txTitle } from '$lib/features/transactions/labels';
  import { ACCOUNT_KIND_LABEL } from '$lib/i18n/strings';
  import type { Transaction } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let { id }: { id: string } = $props();
  const account = $derived(ledger.account(id));
  const month = $derived(ui.month);
  let editOpen = $state(false);
  let adjustOpen = $state(false);

  /** Effect of a transaction on this account in the account currency (signed). */
  function effect(tx: Transaction): number {
    if (tx.kind === 'income') return tx.account_id === id ? tx.amount : 0;
    if (tx.kind === 'expense') return tx.account_id === id ? -tx.amount : 0;
    if (tx.kind === 'adjustment') return tx.account_id === id ? tx.amount : 0;
    let e = 0;
    if (tx.account_id === id) e -= tx.amount;
    if (tx.to_account_id === id) e += tx.to_amount ?? tx.amount;
    return e;
  }
  function kindLabel(k: string): string {
    const en: Record<string, string> = { cash: 'Cash', bank: 'Bank', ewallet: 'E-wallet', credit_card: 'Credit card', loan_payable: 'Payable', loan_receivable: 'Receivable' };
    return t(ACCOUNT_KIND_LABEL[k as keyof typeof ACCOUNT_KIND_LABEL] ?? k, en[k] ?? k);
  }

  const rows = $derived.by(() => {
    if (!account) return [];
    const mine = ledger.transactions.filter((t) => t.account_id === id || t.to_account_id === id).slice().reverse(); // ascending
    let run = account.opening_balance;
    const withBal = mine.map((t) => {
      run += effect(t);
      return { t, e: effect(t), bal: run };
    });
    return withBal.filter((r) => r.t.date.slice(0, 7) === month).reverse();
  });
  const totals = $derived({ in: rows.reduce((s, r) => s + (r.e > 0 ? r.e : 0), 0), out: rows.reduce((s, r) => s + (r.e < 0 ? -r.e : 0), 0) });
  const groups = $derived.by(() => {
    const out: { date: string; rows: typeof rows }[] = [];
    for (const r of rows) {
      let g = out[out.length - 1];
      if (!g || g.date !== r.t.date) out.push((g = { date: r.t.date, rows: [] }));
      g.rows.push(r);
    }
    return out;
  });
  const cur = $derived(account?.currency ?? 'IDR');
</script>

<BackHeader title={account?.name ?? t('Dompet', 'Account')} back="/akun">
  {#snippet actions()}
    {#if account}<IconButton icon="edit" label={t('Ubah dompet', 'Edit account')} onclick={() => (editOpen = true)} />{/if}
  {/snippet}
</BackHeader>

{#if !account}
  <EmptyState icon="wallet" title={t('Dompet tidak ditemukan', 'Account not found')} body={t('Dompet ini mungkin sudah dihapus.', 'This account may have been deleted.')} actionLabel={t('Ke daftar dompet', 'Go to account list')} href={base + '/akun'} />
{:else}
  <PullToRefresh onrefresh={() => sync.runNow()}>
    <div class="bd-page">
      <div class="hero">
        <AccountAvatar {id} size="lg" />
        <div class="bd-caption">{kindLabel(account.kind)} · {t('per hari ini', 'as of today')}</div>
        <div class="bd-hero-num" data-testid="statement-balance"><CountUp value={balance(id)} format={(n) => formatMoney(n, cur)} /></div>
      </div>
      <div class="bd-grid-2">
        <Button variant="secondary" icon="sliders" onclick={() => (adjustOpen = true)} data-testid="adjust-button">{t('Sesuaikan saldo', 'Adjust balance')}</Button>
        {#if account.kind === 'credit_card'}
          <Button variant="secondary" icon="credit-card" href={base + '/akun/' + id + '/tagihan'}>{t('Lihat tagihan', 'View bill')}</Button>
        {:else}
          <Button variant="secondary" icon="arrow-right-left" onclick={() => ui.openAdd({ kind: 'transfer', fromAccountId: id })}>{t('Transfer', 'Transfer')}</Button>
        {/if}
      </div>
      <div class="strip">
        <div class="bd-stat"><span class="bd-stat__label">{t('Masuk', 'In')}</span><span class="bd-amount bd-amount--income" style="font-weight:600">{formatMoney(totals.in, cur)}</span></div>
        <div class="bd-stat"><span class="bd-stat__label">{t('Keluar', 'Out')}</span><span class="bd-amount" style="font-weight:600">{formatMoney(totals.out, cur)}</span></div>
      </div>
      {#if !groups.length}
        <EmptyState icon="receipt" title={t('Belum ada catatan bulan ini', 'No entries this month')} body={t('Di sini, Bendahara menampilkan transaksi dompet ini dan saldo setelah tiap transaksi.', 'Transactions on this account will appear here with their running balance.')} actionLabel={t('Catat transaksi', 'Record transaction')} onaction={() => ui.openAdd({ fromAccountId: id })} />
      {:else}
        <div class="bd-card" data-testid="statement-list">
          {#each groups as g (g.date)}
            <div class="bd-group-head"><span>{formatDate(g.date, { weekday: true, short: true })}</span></div>
            {#each g.rows as r (r.t.id)}
              <a class="bd-item" href={base + '/transaksi/' + r.t.id} data-testid="statement-row">
                <Disc size="sm" icon={r.t.kind === 'transfer' ? 'arrow-right-left' : r.t.kind === 'adjustment' ? 'settings' : (ledger.category(r.t.category_id)?.icon ?? 'circle-ellipsis')} colour={r.t.kind === 'transfer' || r.t.kind === 'adjustment' ? 'cat-0' : (ledger.category(r.t.category_id)?.colour ?? 'cat-0')} />
                <span class="bd-item__body"><span class="bd-item__title">{txTitle(r.t)}</span></span>
                <span class="bd-item__value" style="display:flex;flex-direction:column;align-items:flex-end">
                  <span class="bd-amount {r.e > 0 ? 'bd-amount--income' : ''}">{formatMoney(r.e, cur, { sign: true })}</span>
                  <span class="bd-caption bd-amount" data-testid="running">{formatMoney(r.bal, cur)}</span>
                </span>
              </a>
            {/each}
          {/each}
        </div>
      {/if}
    </div>
  </PullToRefresh>
  <AccountForm bind:open={editOpen} accountId={id} />
  <ReconcileDialog bind:open={adjustOpen} accountId={id} />
{/if}

<style>
  .hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-3) 0;
  }
  .strip {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
</style>
