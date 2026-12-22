<script lang="ts">
  import { onMount } from 'svelte';
  import Button from '$lib/ui/Button.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import ConflictDiff from './ConflictDiff.svelte';
  import { listConflicts, useMine, useServer, discardConflict } from '$lib/sync/conflicts';
  import { syncStatus } from '$lib/sync/status.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { ui, toast } from '$lib/stores/ui.svelte';
  import { formatMoney, formatDate, relativeTime } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';
  import { categoryName } from '$lib/features/transactions/labels';
  import type { ConflictEntry, EntityName } from '$lib/api/types';

  let items = $state<ConflictEntry[]>([]);
  let busy = $state<string | null>(null);

  async function load() {
    items = await listConflicts();
  }
  onMount(load);
  $effect(() => {
    void syncStatus.conflicts;
    void load();
  });

  const ENTITY: Record<EntityName, string> = {
    ledgers: 'Ruang', members: 'Anggota', accounts: 'Dompet', categories: 'Kategori', tags: 'Tag', transactions: 'Transaksi', receipts: 'Struk', budgets: 'Anggaran',
    recurring: 'Tagihan rutin', goals: 'Target', loans: 'Pinjaman', card_statements: 'Tagihan kartu', settings: 'Pengaturan', activities: 'Aktivitas'
  };
  const ENTITY_EN: Record<EntityName, string> = {
    ledgers: 'Ledger', members: 'Members', accounts: 'Accounts', categories: 'Categories', tags: 'Tags', transactions: 'Transactions', receipts: 'Receipts', budgets: 'Budgets',
    recurring: 'Recurring bills', goals: 'Goals', loans: 'Loans', card_statements: 'Card bills', settings: 'Settings', activities: 'Activity'
  };

  function title(c: ConflictEntry): string {
    const d = ((c.server as unknown as Record<string, unknown>) ?? c.mine ?? {}) as Record<string, unknown>;
    const parts = [t(ENTITY[c.entity], ENTITY_EN[c.entity] ?? ENTITY[c.entity])];
    if (c.entity === 'transactions') {
      const tx = ledger.get('transactions', c.id);
      const src = (tx ?? d) as Record<string, unknown>;
      if (src.category_id) parts.push(categoryName(String(src.category_id)));
      if (src.amount) parts.push(formatMoney(Number(src.amount), String(src.currency ?? 'IDR')));
      if (src.date) parts.push(formatDate(String(src.date), { short: true }));
    } else if (d.name) parts.push(String(d.name));
    return parts.join(' · ');
  }

  async function run(c: ConflictEntry, fn: (c: ConflictEntry) => Promise<void>, msg: string) {
    busy = c.op_id;
    try {
      await fn(c);
      toast(msg, { tone: 'success' });
    } finally {
      busy = null;
      await load();
    }
  }
  async function edit(c: ConflictEntry) {
    const live = ledger.get('transactions', c.id);
    await discardConflict(c);
    ui.openAdd({ mode: live ? 'edit' : 'new', txId: live?.id, prefill: { ...(c.mine ?? {}), id: c.id } });
    await load();
  }
</script>

{#if !items.length}
  <EmptyState icon="success" title={t('Tidak ada konflik', 'No conflicts')} body={t('Semua perubahan dari perangkat ini sudah cocok dengan data di server.', 'All changes from this device match the server.')} />
{:else}
  <div class="bd-page" data-testid="conflict-list">
    {#each items as c (c.op_id)}
      <article class="bd-card bd-card--pad bd-page" style="gap:var(--space-3)" data-testid="conflict" data-kind={c.kind}>
        <div class="bd-row" style="justify-content:space-between;align-items:flex-start">
          <strong>{title(c)}</strong>
          <Badge tone={c.kind === 'conflict' ? 'warning' : 'error'}>{c.kind === 'conflict' ? t('Konflik', 'Conflict') : c.kind === 'rejected' ? t('Ditolak', 'Rejected') : t('Terhapus', 'Deleted')}</Badge>
        </div>
        {#if c.kind === 'conflict'}
          <ConflictDiff entry={c} />
          {#if c.server}<p class="bd-caption">{t('', 'Changed on the server by ')}{ledger.member(c.server.updated_by)?.display_name ?? t('anggota lain', 'another member')}{t(' mengubah data di server ', ' ')}{relativeTime(c.server.updated_at)}.</p>{/if}
          <div class="bd-row" style="flex-wrap:wrap;gap:var(--space-2)">
            <Button variant="primary" loading={busy === c.op_id} onclick={() => run(c, useMine, t('Versi kamu sudah dikirim ulang', 'Your version was re-sent'))} data-testid="use-mine">{t('Pakai versi saya', 'Use mine')}</Button>
            <Button variant="secondary" onclick={() => run(c, useServer, t('Versi server sekarang dipakai', 'Server version used'))} data-testid="use-server">{t('Pakai versi server', 'Use server')}</Button>
          </div>
        {:else if c.kind === 'rejected'}
          <p class="bd-muted">{c.error ?? t('Server menolak perubahan ini.', 'The server rejected this change.')}</p>
          <div class="bd-row" style="flex-wrap:wrap;gap:var(--space-2)">
            {#if c.entity === 'transactions' && c.mine}<Button variant="primary" onclick={() => edit(c)}>{t('Ubah', 'Edit')}</Button>{/if}
            <Button variant="secondary" onclick={() => run(c, discardConflict, t('Dibuang', 'Discarded'))}>{t('Buang', 'Discard')}</Button>
          </div>
        {:else}
          <p class="bd-muted">{t('Data ini sudah dihapus secara permanen dari server.', 'This record was permanently deleted on the server.')}</p>
          <div><Button variant="secondary" onclick={() => run(c, discardConflict, t('Dibuang', 'Discarded'))}>{t('Buang', 'Discard')}</Button></div>
        {/if}
      </article>
    {/each}
  </div>
{/if}
