<script lang="ts">
  import Input from '$lib/ui/Input.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Button from '$lib/ui/Button.svelte';
  import RowCard from '../RowCard.svelte';
  import { repo } from '$lib/db/repo';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { uuidv7 } from '$domain/uuid.js';
  import { monthsBetween } from '$domain/date.js';
  import { parseMinorText } from '$lib/features/accounts/moneytext';
  import { formatMoney } from '$lib/i18n/format';
  import { LOAN_METHOD_LABEL } from '$lib/i18n/strings';
  import type { LoanDirection, LoanMethod } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  const METHOD_EN: Record<string, string> = { annuity: 'Annuity', flat: 'Flat interest', none: 'No interest' };

  interface Row {
    key: string; direction: LoanDirection; who: string; principal: string; remaining: string; rate: string; method: LoanMethod; term: string; instalment: string; due: string;
    start: string; pay: string;
  }
  let { data = $bindable() }: { data?: { rows: Row[] } } = $props();
  const payOptions = $derived(ledger.accounts.filter((a) => ['cash', 'bank', 'ewallet'].includes(a.kind) && !a.archived).map((a) => ({ value: a.id, label: a.name })));
  const blank = (): Row => ({
    key: uuidv7(), direction: 'payable', who: '', principal: '', remaining: '', rate: '0', method: 'none', term: '', instalment: '', due: '10', start: session.today,
    pay: ledger.accounts.find((a) => ['cash', 'bank', 'ewallet'].includes(a.kind) && !a.archived)?.id ?? ''
  });
  if (!data) data = { rows: [] };
  const existing = $derived(ledger.loans);
  let error = $state('');
  let rowErr = $state<Record<string, string>>({});

  export function validate(): string | null {
    rowErr = {};
    error = '';
    const names = ledger.accounts.map((a) => a.name.trim().toLowerCase());
    for (const r of data!.rows) {
      const p = parseMinorText(r.principal, 'IDR');
      const rem = parseMinorText(r.remaining, 'IDR');
      const inst = r.instalment.trim() ? parseMinorText(r.instalment, 'IDR') : null;
      const term = r.term.trim() ? Number(r.term) : null;
      const rate = Number(r.rate.replace(',', '.') || 0);
      const due = Number(r.due);
      if (!r.who.trim()) rowErr[r.key] = t('Isi nama pihak (bank atau orang).', 'Enter the counterparty name (bank or person).');
      else if (names.includes(r.who.trim().toLowerCase()) || data!.rows.filter((x) => x.who.trim().toLowerCase() === r.who.trim().toLowerCase()).length > 1) rowErr[r.key] = t('Nama pihak sudah dipakai dompet lain.', 'That counterparty name is already used by another account.');
      else if (!p || p <= 0) rowErr[r.key] = t('Pokok awal harus lebih dari 0.', 'The opening principal must be greater than 0.');
      else if (rem === null || rem < 0 || rem > p) rowErr[r.key] = t('Isi sisa pokok antara 0 dan jumlah pokok awal.', 'The remaining balance must be between 0 and the opening principal.');
      else if (!(rate >= 0 && rate <= 100)) rowErr[r.key] = t('Bunga harus 0–100%.', 'Interest must be 0–100%.');
      else if (term === null && !inst) rowErr[r.key] = t('Isi jangka waktu (bulan) atau cicilan per bulan.', 'Enter the term (months) or the monthly instalment.');
      else if (term !== null && !(term >= 1 && term <= 600)) rowErr[r.key] = t('Isi jangka waktu antara 1 dan 600 bulan.', 'Term must be 1–600 months.');
      else if (!(due >= 1 && due <= 31)) rowErr[r.key] = t('Isi tanggal jatuh tempo dengan angka 1–31.', 'Due date must be 1–31.');
      else if (!r.start) rowErr[r.key] = t('Isi tanggal mulai.', 'Enter the start date.');
    }
    return Object.keys(rowErr).length ? t('Periksa pinjaman yang ditandai.', 'Check the highlighted loans.') : null;
  }
  export async function commit() {
    let sort = ledger.accounts.reduce((m, a) => Math.max(m, a.sort), 0);
    const ops: Parameters<typeof repo.batch>[0] = [];
    for (const r of data!.rows) {
      const accId = uuidv7();
      const rem = parseMinorText(r.remaining, 'IDR') ?? 0;
      const payable = r.direction === 'payable';
      ops.push({
        entity: 'accounts', id: accId,
        data: {
          name: r.who.trim(), kind: payable ? 'loan_payable' : 'loan_receivable', currency: 'IDR', opening_balance: payable ? -rem : rem, opening_date: session.today, owner_member_id: null,
          icon: 'hand-coins', colour: 'cat-6', include_in_total: 0, sort: (sort += 10)
        }
      });
      ops.push({
        entity: 'loans', id: uuidv7(),
        data: {
          account_id: accId, direction: r.direction, counterparty: r.who.trim(), principal: parseMinorText(r.principal, 'IDR'), annual_rate: Number(r.rate.replace(',', '.') || 0), method: r.method,
          term_months: r.term.trim() ? Number(r.term) : null, instalment: r.instalment.trim() ? parseMinorText(r.instalment, 'IDR') : null, due_day: Number(r.due), start_date: r.start,
          first_instalment_no: Math.max(1, monthsBetween(r.start.slice(0, 7), session.currentMonth) + 1), pay_account_id: r.pay || null, note: ''
        }
      });
    }
    await repo.batch(ops);
    data!.rows = [];
  }
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <p class="bd-muted">{t('Opsional. Catat utang (kita berutang) dan piutang (orang lain berutang kepada kita). Isi juga cicilannya.', 'Optional. Record payables (we owe) and receivables (others owe us) with their instalments.')}</p>
  {#if existing.length}
    <div class="bd-card">
      {#each existing as l (l.id)}
        <div class="bd-item" style="cursor:default"><span class="bd-item__body"><span class="bd-item__title">{l.counterparty}</span><span class="bd-item__sub">{l.direction === 'payable' ? t('Utang', 'Payable') : t('Piutang', 'Receivable')} · {t('pokok ', 'principal ')}{formatMoney(l.principal, 'IDR')}</span></span></div>
      {/each}
    </div>
  {/if}
  {#each data.rows as r, i (r.key)}
    <RowCard title={t('Pinjaman ' + (existing.length + i + 1), 'Loan ' + (existing.length + i + 1))} onremove={() => (data!.rows = data!.rows.filter((x) => x.key !== r.key))}>
      <Select label={t('Jenis pinjaman', 'Direction')} bind:value={r.direction} options={[{ value: 'payable', label: t('Utang (kita berutang)', 'Payable (we owe)') }, { value: 'receivable', label: t('Piutang (orang lain berutang kepada kita)', 'Receivable (others owe us)') }]} />
      <Input label={t('Pihak', 'Counterparty')} bind:value={r.who} error={rowErr[r.key]} placeholder={t('Contoh: Bank BRI atau Mas Andi', 'Example: Bank BRI or Mas Andi')} />
      <div class="bd-grid-2">
        <MoneyInput label={t('Pokok awal', 'Opening principal')} bind:value={r.principal} />
        <MoneyInput label={t('Sisa pokok saat ini', 'Remaining balance')} bind:value={r.remaining} />
      </div>
      <div class="bd-grid-2">
        <Input label={t('Bunga per tahun (%)', 'Interest (%/year)')} bind:value={r.rate} inputmode="decimal" />
        <Select label={t('Metode', 'Method')} bind:value={r.method} options={(['annuity', 'flat', 'none'] as LoanMethod[]).map((m) => ({ value: m, label: t(LOAN_METHOD_LABEL[m], METHOD_EN[m] ?? LOAN_METHOD_LABEL[m]) }))} />
      </div>
      <div class="bd-grid-2">
        <Input label={t('Jangka waktu (bulan)', 'Term (months)')} bind:value={r.term} inputmode="numeric" />
        <MoneyInput label={t('Cicilan per bulan', 'Monthly instalment')} bind:value={r.instalment} />
      </div>
      <div class="bd-grid-2">
        <Input label={t('Tanggal jatuh tempo', 'Due day (date)')} bind:value={r.due} inputmode="numeric" />
        <Input label={t('Tanggal mulai', 'Start date')} type="date" bind:value={r.start} />
      </div>
      <Select label={r.direction === 'payable' ? t('Bayar dari dompet', 'Pay from account') : t('Dompet penerima cicilan', 'Receive into account')} bind:value={r.pay} options={payOptions} />
    </RowCard>
  {/each}
  {#if error}<div class="bd-error" role="alert">{error}</div>{/if}
  <Button variant="secondary" icon="plus" onclick={() => data!.rows.push(blank())}>{t('Tambah pinjaman', 'Add loan')}</Button>
</div>
