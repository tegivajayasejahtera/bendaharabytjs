<script lang="ts">
  import { flip } from 'svelte/animate';
  import Button from '$lib/ui/Button.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import AccountAvatar from '$lib/ui/AccountAvatar.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import { base } from '$app/paths';
  import AccountForm from './AccountForm.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { balance, balanceBase } from '$lib/stores/selectors';
  import { repo } from '$lib/db/repo';
  import { formatMoney } from '$lib/i18n/format';
  import { ACCOUNT_KIND_LABEL, ACCOUNT_GROUP_LABEL } from '$lib/i18n/strings';
  import { haptic } from '$lib/motion/haptics';
  import { isReduced } from '$lib/motion/reduced.svelte';
  import type { Account } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let { autoNew = false }: { autoNew?: boolean } = $props();
  let formOpen = $state(false);
  let autoOpened = false;
  $effect(() => {
    if (autoNew && !autoOpened) {
      autoOpened = true;
      openNew();
    }
  });
  let editId = $state<string | null>(null);
  let sorting = $state(false);
  let order = $state<Record<string, string[]>>({});
  let dragging = $state<string | null>(null);

  const GROUPS = [
    { key: 'cashbank', kinds: ['cash', 'bank', 'ewallet'] },
    { key: 'card', kinds: ['credit_card'] },
    { key: 'payable', kinds: ['loan_payable'] },
    { key: 'receivable', kinds: ['loan_receivable'] }
  ] as const;

  const groups = $derived(
    GROUPS.map((g) => {
      const base_ = ledger.accounts.filter((a) => !a.archived && (g.kinds as readonly string[]).includes(a.kind));
      const ids = order[g.key];
      const accounts = ids ? ids.map((id) => base_.find((a) => a.id === id)).filter((a): a is Account => !!a).concat(base_.filter((a) => !ids.includes(a.id))) : base_;
      const total = accounts.reduce((s, a) => s + (balanceBase(a.id) ?? 0), 0);
      return { ...g, accounts, total };
    }).filter((g) => g.accounts.length)
  );
  const archived = $derived(ledger.accounts.filter((a) => a.archived));

  function kindLabel(kind: Account['kind']): string {
    const en: Record<string, string> = { cash: 'Cash', bank: 'Bank', ewallet: 'E-wallet', credit_card: 'Credit card', loan_payable: 'Payable', loan_receivable: 'Receivable' };
    return t(ACCOUNT_KIND_LABEL[kind], en[kind] ?? ACCOUNT_KIND_LABEL[kind]);
  }
  function groupLabel(key: string): string {
    const en: Record<string, string> = { cashbank: 'Cash & bank', card: 'Credit cards', payable: 'Payables', receivable: 'Receivables', archived: 'Archived' };
    return t(ACCOUNT_GROUP_LABEL[key as keyof typeof ACCOUNT_GROUP_LABEL], en[key] ?? key);
  }
  function sub(a: Account): string {
    const owner = a.owner_member_id ? (ledger.member(a.owner_member_id)?.display_name ?? '') : t('Bersama', 'Shared');
    return owner + ' · ' + kindLabel(a.kind) + (a.currency !== 'IDR' ? ' · ' + a.currency : '');
  }

  function openEdit(id: string) {
    editId = id;
    formOpen = true;
  }
  function openNew() {
    editId = null;
    formOpen = true;
  }

  // ---- reorder (pointer drag on the grip, or ArrowUp/ArrowDown on it)
  function startSort() {
    sorting = true;
    order = {};
  }
  async function finishSort() {
    sorting = false;
    const updates: { entity: 'accounts'; id: string; data: Record<string, unknown> }[] = [];
    let n = 10;
    for (const g of groups) {
      for (const a of g.accounts) {
        if (a.sort !== n) updates.push({ entity: 'accounts', id: a.id, data: { sort: n } });
        n += 10;
      }
    }
    order = {};
    if (updates.length) await repo.batch(updates);
  }
  function moveTo(key: string, id: string, idx: number) {
    const g = groups.find((x) => x.key === key);
    if (!g) return;
    const ids = g.accounts.map((a) => a.id).filter((x) => x !== id);
    ids.splice(Math.max(0, Math.min(ids.length, idx)), 0, id);
    order = { ...order, [key]: ids };
  }
  function gripDown(e: PointerEvent, key: string, id: string) {
    dragging = id;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    haptic('tick');
  }
  function gripMove(e: PointerEvent, key: string, id: string) {
    if (dragging !== id) return;
    const rows = [...document.querySelectorAll<HTMLElement>('[data-sort-group="' + key + '"] [data-sort-id]')];
    let target = rows.length - 1;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) {
        target = i;
        break;
      }
    }
    const cur = rows.findIndex((r) => r.dataset.sortId === id);
    if (target !== cur) moveTo(key, id, target);
  }
  function gripUp() {
    dragging = null;
  }
  function gripKey(e: KeyboardEvent, key: string, id: string, idx: number) {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveTo(key, id, idx - 1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveTo(key, id, idx + 1);
    }
  }
</script>

<div class="bd-page">
  <div class="bd-row">
    <Button variant="primary" icon="plus" onclick={openNew} data-testid="add-account">{t('Tambah dompet', 'Add account')}</Button>
    <span class="bd-spacer"></span>
    {#if ledger.accounts.length > 1}
      {#if sorting}<Button variant="secondary" onclick={finishSort}>{t('Selesai', 'Done')}</Button>{:else}<Button variant="ghost" onclick={startSort}>{t('Urutkan', 'Reorder')}</Button>{/if}
    {/if}
  </div>

  {#if !ledger.accounts.length}
    <EmptyState icon="wallet" title={t('Belum ada dompet', 'No accounts yet')} body={t('Tambahkan dompet tunai, rekening bank, atau kartu untuk mencatat saldo dan transaksi.', 'Add a wallet, bank account, or card so balances and transactions have a home.')} actionLabel={t('Tambah dompet', 'Add account')} onaction={openNew} />
  {/if}

  {#each groups as g (g.key)}
    <section>
      <div class="bd-row" style="justify-content:space-between;margin-bottom:var(--space-2)">
        <h2 class="bd-section-title" style="font-size:var(--text-body-size)">{groupLabel(g.key)}</h2>
        <span class="bd-caption bd-amount" data-testid="group-total">{formatMoney(g.total, 'IDR')}</span>
      </div>
      <div class="bd-card" data-sort-group={g.key}>
        {#each g.accounts as a, i (a.id)}
          <div class="acc" animate:flip={{ duration: isReduced() ? 0 : 200 }} data-sort-id={a.id} style={dragging === a.id ? 'box-shadow:var(--shadow-md);position:relative;z-index:2;background:var(--color-surface)' : ''}>
            {#if sorting}
              <button
                type="button" class="grip" aria-label={t('Geser ' + a.name + ' untuk mengurutkan', 'Move ' + a.name)} onpointerdown={(e) => gripDown(e, g.key, a.id)} onpointermove={(e) => gripMove(e, g.key, a.id)}
                onpointerup={gripUp} onpointercancel={gripUp} onkeydown={(e) => gripKey(e, g.key, a.id, i)}
              ><Icon name="grip-vertical" /></button>
            {/if}
            {#snippet row()}
              <AccountAvatar id={a.id} />
              <span class="bd-item__body">
                <span class="bd-item__title">{a.name}</span>
                <span class="bd-item__sub">{sub(a)}</span>
              </span>
              <span class="bd-item__value" style="display:flex;flex-direction:column;align-items:flex-end">
                <span class="bd-amount">{formatMoney(balance(a.id), a.currency)}</span>
                {#if a.currency !== 'IDR'}<span class="bd-caption">{balanceBase(a.id) === null ? t('kurs belum ada', 'no exchange rate yet') : formatMoney(balanceBase(a.id)!, 'IDR')}</span>{/if}
              </span>
            {/snippet}
            {#if sorting}
              <div class="bd-item" style="flex:1;cursor:default">{@render row()}</div>
            {:else}
              <a class="bd-item" style="flex:1" href={base + '/akun/' + a.id} data-testid="account-row">{@render row()}</a>
              <button type="button" class="bd-btn bd-btn--ghost bd-btn--icon bd-btn--sm" aria-label={t('Ubah ' + a.name, 'Edit ' + a.name)} onclick={() => openEdit(a.id)}><Icon name="edit" size="sm" /></button>
            {/if}
          </div>
        {/each}
      </div>
    </section>
  {/each}

  {#if archived.length}
    <details class="bd-accordion">
      <summary>{groupLabel('archived')} ({archived.length})</summary>
      <div class="bd-card">
        {#each archived as a (a.id)}
          <button type="button" class="bd-item" onclick={() => openEdit(a.id)}>
            <AccountAvatar id={a.id} />
            <span class="bd-item__body"><span class="bd-item__title">{a.name}</span><span class="bd-item__sub">{sub(a)}</span></span>
            <span class="bd-item__value bd-amount">{formatMoney(balance(a.id), a.currency)}</span>
          </button>
        {/each}
      </div>
    </details>
  {/if}
</div>

<AccountForm bind:open={formOpen} accountId={editId} />

<style>
  .acc {
    display: flex;
    align-items: center;
    border-top: var(--border-width) solid var(--color-border);
    background: var(--color-surface);
  }
  .acc:first-child {
    border-top: 0;
  }
  .acc .bd-item {
    border-top: 0;
  }
  .grip {
    min-width: var(--bd-touch);
    min-height: var(--bd-touch);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: none;
    border: 0;
    color: var(--color-text-muted);
    touch-action: none;
    cursor: grab;
  }
</style>
