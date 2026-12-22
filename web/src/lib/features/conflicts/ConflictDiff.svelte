<script lang="ts">
  import { ledger } from '$lib/stores/ledger.svelte';
  import { formatMoney, formatDate } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';
  import type { ConflictEntry } from '$lib/api/types';

  let { entry }: { entry: ConflictEntry } = $props();

  const LABELS: Record<string, string> = {
    amount: 'Nominal', date: 'Tanggal', note: 'Catatan', category_id: 'Kategori', account_id: 'Dompet', to_account_id: 'Dompet tujuan', member_id: 'Oleh', kind: 'Jenis',
    name: 'Nama', tag_ids: 'Tag', rate_to_base: 'Kurs', to_amount: 'Nominal diterima', opening_balance: 'Saldo awal', archived: 'Diarsipkan', icon: 'Ikon', colour: 'Warna',
    target_amount: 'Target', target_date: 'Tanggal target', active: 'Aktif', value: 'Nilai', sort: 'Urutan', display_name: 'Nama tampilan', credit_limit: 'Limit',
    statement_day: 'Tanggal cetak tagihan', due_day: 'Jatuh tempo', freq: 'Frekuensi', interval: 'Setiap', start_date: 'Mulai', end_date: 'Berakhir', counterparty: 'Pihak',
    principal: 'Pokok', annual_rate: 'Bunga (% per tahun)', instalment: 'Cicilan', carry_over: 'Bawa sisa', owner_member_id: 'Pemilik', include_in_total: 'Sertakan dalam total saldo'
  };
  const LABELS_EN: Record<string, string> = {
    amount: 'Amount', date: 'Date', note: 'Note', category_id: 'Category', account_id: 'Account', to_account_id: 'To account', member_id: 'By', kind: 'Type',
    name: 'Name', tag_ids: 'Tag', rate_to_base: 'Rate', to_amount: 'Amount received', opening_balance: 'Opening balance', archived: 'Archived', icon: 'Icon', colour: 'Colour',
    target_amount: 'Target', target_date: 'Target date', active: 'Active', value: 'Value', sort: 'Order', display_name: 'Display name', credit_limit: 'Limit',
    statement_day: 'Statement day', due_day: 'Due day', freq: 'Frequency', interval: 'Every', start_date: 'Start', end_date: 'End', counterparty: 'Counterparty',
    principal: 'Principal', annual_rate: 'Interest (%/yr)', instalment: 'Instalment', carry_over: 'Carry over', owner_member_id: 'Owner', include_in_total: 'Include in total'
  };
  const HIDDEN = new Set(['version', 'created_at', 'created_by', 'updated_at', 'updated_by', 'deleted_at', 'id', 'ledger_id', '_pending', '_local', 'base_amount']);

  function fmt(key: string, v: unknown, cur: string): string {
    if (v === null || v === undefined || v === '') return '-';
    if (key === 'account_id' || key === 'to_account_id') return ledger.account(String(v))?.name ?? t('(dihapus)', '(deleted)');
    if (key === 'category_id') return ledger.category(String(v))?.name ?? t('(dihapus)', '(deleted)');
    if (key === 'member_id' || key === 'owner_member_id') return ledger.member(String(v))?.display_name ?? '-';
    if (key === 'tag_ids') return (v as string[]).map((id) => ledger.tags.find((t) => t.id === id)?.name ?? id).join(', ') || '-';
    if (key === 'date' || key.endsWith('_date')) return formatDate(String(v));
    if (key === 'amount' || key === 'to_amount' || key === 'opening_balance' || key === 'target_amount' || key === 'credit_limit' || key === 'principal' || key === 'instalment') return formatMoney(Number(v), cur);
    if (typeof v === 'boolean') return v ? t('Ya', 'Yes') : t('Tidak', 'No');
    if (v === 0 || v === 1) return key === 'archived' || key === 'active' || key === 'carry_over' || key === 'include_in_total' ? (v ? t('Ya', 'Yes') : t('Tidak', 'No')) : String(v);
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }

  const diffs = $derived.by(() => {
    const server = (entry.server ?? {}) as unknown as Record<string, unknown>;
    const mine = entry.mine ?? {};
    const cur = String(server.currency ?? mine.currency ?? 'IDR');
    const keys = new Set([...Object.keys(mine), ...Object.keys(server)]);
    const out: { key: string; label: string; mine: string; server: string }[] = [];
    for (const k of keys) {
      if (HIDDEN.has(k)) continue;
      if (entry.mine === null && entry.op === 'delete') continue;
      if (JSON.stringify(mine[k]) === JSON.stringify(server[k])) continue;
      const idLabel = LABELS[k] ?? k;
      out.push({ key: k, label: LABELS[k] ? t(idLabel, LABELS_EN[k] ?? idLabel) : k, mine: fmt(k, mine[k], cur), server: fmt(k, server[k], cur) });
    }
    return out;
  });
</script>

{#if entry.op === 'delete'}
  <p class="bd-muted">{t('Kamu menghapus data ini. Data yang sama sudah berubah di perangkat lain.', 'You deleted this record, but it was changed on another device.')}</p>
{:else if diffs.length}
  <div class="bd-table-wrap">
    <table class="bd-table bd-table--compact" data-testid="conflict-diff">
      <thead><tr><th>{t('Isian', 'Field')}</th><th>{t('Versi saya', 'Mine')}</th><th>{t('Versi server', 'Server')}</th></tr></thead>
      <tbody>
        {#each diffs as d (d.key)}<tr><td>{d.label}</td><td>{d.mine}</td><td>{d.server}</td></tr>{/each}
      </tbody>
    </table>
  </div>
{/if}
