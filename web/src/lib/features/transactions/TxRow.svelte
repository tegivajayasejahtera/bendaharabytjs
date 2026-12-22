<script lang="ts">
  import { base } from '$app/paths';
  import Disc from '$lib/ui/Disc.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import SwipeRow from '$lib/ui/SwipeRow.svelte';
  import { goto } from '$app/navigation';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { formatMoney } from '$lib/i18n/format';
  import { deleteTxWithUndo } from '$lib/actions/tx';
  import { txTitle, txSubtitle, isDuplicateSuspect } from './labels';
  import type { Transaction } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let { tx, swipe = true, showDate = false }: { tx: Transaction; swipe?: boolean; showDate?: boolean } = $props();

  const cat = $derived(tx.category_id ? ledger.category(tx.category_id) : undefined);
  const icon = $derived(tx.kind === 'transfer' ? 'arrow-right-left' : tx.kind === 'adjustment' ? 'settings' : (cat?.icon ?? 'circle-ellipsis'));
  const colour = $derived(tx.kind === 'transfer' || tx.kind === 'adjustment' ? 'cat-0' : (cat?.colour ?? 'cat-0'));
  const hasReceipt = $derived(ledger.receipts.some((r) => r.tx_id === tx.id));
  const dup = $derived(isDuplicateSuspect(tx));
  const fresh = $derived(Date.now() - new Date(tx.created_at).getTime() < 2500);
  const amountText = $derived(
    tx.kind === 'expense'
      ? formatMoney(-tx.amount, tx.currency)
      : tx.kind === 'income'
        ? formatMoney(tx.amount, tx.currency, { sign: true })
        : tx.kind === 'transfer'
          ? '\u2192 ' + formatMoney(tx.amount, tx.currency)
          : formatMoney(tx.amount, tx.currency, { sign: true })
  );
  const tone = $derived(tx.kind === 'income' ? 'income' : tx.kind === 'expense' ? 'expense' : tx.kind === 'transfer' ? 'transfer' : tx.amount >= 0 ? 'income' : 'expense');

  const edit = () => (tx.kind === 'adjustment' ? goto(base + '/transaksi/' + tx.id) : ui.openAdd({ mode: 'edit', txId: tx.id }));
</script>

{#snippet body()}
  <a class="bd-item" href={base + '/transaksi/' + tx.id} data-testid="tx-row" data-id={tx.id}>
    <Disc {icon} {colour} />
    <span class="bd-item__body">
      <span class="bd-item__title">{txTitle(tx)}</span>
      <span class="bd-item__sub">
        {txSubtitle(tx)}{#if hasReceipt}&nbsp;<Icon name="paperclip" size="sm" />{/if}
      </span>
    </span>
    {#if dup}<Badge tone="warning">{t('Kemungkinan ganda', 'Duplicate?')}</Badge>{/if}
    <span class="bd-item__value bd-amount bd-amount--{tone}" data-testid="tx-amount">{amountText}</span>
  </a>
{/snippet}

{#if swipe}
  <SwipeRow flash={fresh} actions={[{ label: t('Ubah', 'Edit'), icon: 'edit', onaction: edit }, { label: t('Hapus', 'Delete'), icon: 'trash', tone: 'danger', onaction: () => deleteTxWithUndo(tx.id) }]}>
    {@render body()}
  </SwipeRow>
{:else}
  {@render body()}
{/if}
