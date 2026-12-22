<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Select from '$lib/ui/Select.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import AmountField from '$lib/features/budgets/AmountField.svelte';
  import DraftBanner from '$lib/features/drafts/DraftBanner.svelte';
  import { clearDraft } from '$lib/features/drafts/drafts';
  import { draftKey, persistDraft, resumeDraft, type FormSnapshot } from '$lib/features/drafts/snapshot';
  import { schedule } from '$domain/loan.js';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { createLoan, updateLoan, deleteLoan, loanTxCount } from '$lib/actions/loan';
  import { LOAN_METHOD_LABEL } from '$lib/i18n/strings';
  import { formatMoney } from '$lib/i18n/format';
  import { haptic } from '$lib/motion/haptics';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import type { LoanDirection, LoanMethod } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let { loanId = null, open = $bindable(false) }: { loanId?: string | null; open?: boolean } = $props();
  const loan = $derived(loanId ? ledger.get('loans', loanId) : undefined);

  let direction = $state<LoanDirection>('payable');
  let party = $state('');
  let principal = $state(0);
  let remaining = $state(0);
  let rate = $state<number | string>(0);
  let method = $state<LoanMethod>('annuity');
  let term = $state<number | string>('');
  let instalment = $state(0);
  let dueDay = $state(20);
  let start = $state('');
  let payAcc = $state('');
  let note = $state('');
  let submitted = $state(false);
  let busy = $state(false);
  let confirmDel = $state(false);
  let wasOpen = false;

  // Draft (feedback 11): the sheet reopens with the numbers the member already entered.
  const draftName = $derived(draftKey('pinjaman', loanId));
  let baseline: FormSnapshot = {};
  let hydrated = $state(false);
  let restored = $state(false);
  let loadToken = 0;

  const accounts = $derived(ledger.accounts.filter((a) => !a.archived && ['cash', 'bank', 'ewallet'].includes(a.kind) && a.currency === 'IDR'));
  const methodLabel = (m: LoanMethod) => {
    const en: Record<string, string> = { annuity: 'Annuity', flat: 'Flat interest', none: 'Interest-free' };
    return t(LOAN_METHOD_LABEL[m], en[m] ?? LOAN_METHOD_LABEL[m]);
  };
  const rateN = $derived(method === 'none' ? 0 : Number(rate) || 0);
  const termN = $derived(Number(term) || 0);

  function snapshot(): FormSnapshot {
    return { direction, party, principal, remaining, rate, method, term, instalment, dueDay, start, payAcc, note };
  }

  function reset() {
    submitted = false;
    const l = loan;
    direction = l?.direction ?? 'payable';
    party = l?.counterparty ?? '';
    principal = l?.principal ?? 0;
    remaining = l ? principal : 0;
    rate = l?.annual_rate ?? 0;
    method = l?.method ?? 'annuity';
    term = l?.term_months ?? '';
    instalment = l?.instalment ?? 0;
    dueDay = l?.due_day ?? 20;
    start = l?.start_date ?? session.today;
    payAcc = l?.pay_account_id ?? '';
    note = l?.note ?? '';
    baseline = snapshot();
  }

  function applyDraft(d: FormSnapshot) {
    const s = { ...baseline, ...d };
    direction = (s.direction as LoanDirection) ?? 'payable';
    party = String(s.party ?? '');
    principal = Number(s.principal ?? 0);
    remaining = Number(s.remaining ?? 0);
    rate = s.rate as number | string;
    method = (s.method as LoanMethod) ?? 'annuity';
    term = s.term as number | string;
    instalment = Number(s.instalment ?? 0);
    dueDay = Number(s.dueDay ?? 20);
    start = String(s.start ?? '');
    payAcc = String(s.payAcc ?? '');
    note = String(s.note ?? '');
  }

  function startNew() {
    reset();
    restored = false;
    hydrated = true;
    clearDraft(draftName);
  }

  $effect(() => {
    if (open) {
      if (wasOpen) return;
      wasOpen = true;
      hydrated = false;
      restored = false;
      reset();
      const token = ++loadToken;
      void resumeDraft<FormSnapshot>(draftName, baseline).then((d) => {
        if (token !== loadToken || !open) return;
        if (d) {
          applyDraft(d);
          restored = true;
        }
        hydrated = true;
      });
      return;
    }
    if (!wasOpen) return;
    wasOpen = false;
    hydrated = false;
    restored = false;
    clearDraft(draftName);
  });

  $effect(() => {
    if (!hydrated || !open) return;
    persistDraft(draftName, snapshot(), baseline);
  });

  const preview = $derived.by(() => {
    if (!principal || (!termN && !instalment)) return null;
    try {
      const rows = schedule({ id: 't', account_id: 't', direction, principal, annual_rate: rateN, method, term_months: termN || null, instalment: instalment || null, due_day: dueDay, start_date: start || session.today, first_instalment_no: 1, deleted_at: null }, [], session.today) as { instalment: number }[];
      return rows[0]?.instalment ?? null;
    } catch {
      return null;
    }
  });

  const errors = $derived({
    party: submitted && !party.trim() ? t('Isi nama pihak pemberi atau penerima pinjaman.', 'Counterparty name is required.') : '',
    principal: submitted && principal <= 0 ? t('Pokok harus lebih dari 0.', 'Principal must be greater than 0.') : '',
    remaining: submitted && !loan && (remaining <= 0 || remaining > principal) ? t('Isi sisa pokok antara 1 dan jumlah pokok awal.', 'Remaining must be between 1 and the principal.') : '',
    rate: submitted && (rateN < 0 || rateN > 100) ? t('Isi bunga tahunan dengan angka 0–100%.', 'Interest must be 0–100.') : '',
    term: submitted && !termN && !instalment ? t('Isi jangka waktu atau cicilan per bulan.', 'Enter a term or monthly instalment.') : '',
    start: submitted && !start ? t('Tanggal mulai wajib diisi.', 'Start date is required.') : ''
  });

  async function save() {
    submitted = true;
    if (!party.trim() || principal <= 0 || (!loan && (remaining <= 0 || remaining > principal)) || rateN < 0 || rateN > 100 || (!termN && !instalment) || !start) {
      haptic('error');
      return;
    }
    busy = true;
    try {
      const common = {
        counterparty: party.trim().slice(0, 80), annual_rate: rateN, method, term_months: termN || null, instalment: instalment || null,
        due_day: dueDay, pay_account_id: payAcc || null, note: note.trim()
      };
      if (loan) await updateLoan(loan, common);
      else await createLoan({ ...common, direction, principal, remaining, start_date: start });
      haptic('success');
      toast(loan ? t('Pinjaman diperbarui', 'Loan updated') : t('Pinjaman ditambahkan', 'Loan added'), { tone: 'success' });
      clearDraft(draftName);
      open = false;
    } finally {
      busy = false;
    }
  }
  async function del() {
    if (!loan) return;
    const ok = await deleteLoan(loan);
    if (!ok) toast(t('Pinjaman yang sudah punya catatan tidak bisa dihapus. Tandai pinjaman sebagai lunas.', 'Loans with existing records cannot be deleted. Mark them paid off instead.'), { tone: 'warning' });
    else {
      toast(t('Pinjaman dihapus', 'Loan deleted'));
      open = false;
      void goto(base + '/pinjaman');
    }
  }
</script>

<Sheet bind:open title={loan ? t('Ubah pinjaman', 'Edit loan') : t('Tambah pinjaman', 'Add loan')}>
  <div class="lf">
    {#if restored}<DraftBanner onrestart={startNew} />{/if}
    {#if !loan}
      <div class="lf__chips" role="group" aria-label={t('Jenis pinjaman', 'Direction')}>
        <button type="button" class="bd-chip" aria-pressed={direction === 'payable'} onclick={() => (direction = 'payable')}>{t('Utang (kita berutang)', 'Payable (we owe)')}</button>
        <button type="button" class="bd-chip" aria-pressed={direction === 'receivable'} onclick={() => (direction = 'receivable')}>{t('Piutang', 'Receivable')}</button>
      </div>
    {/if}
    <Input bind:value={party} label={t('Pihak', 'Counterparty')} placeholder={direction === 'payable' ? 'Bank BRI' : t('Mas Andi', 'John Doe')} maxlength={80} error={errors.party} />
    {#if !loan}
      <AmountField bind:value={principal} label={t('Pokok awal', 'Opening principal')} error={errors.principal} />
      <AmountField bind:value={remaining} label={t('Sisa pokok saat ini', 'Current remaining')} error={errors.remaining} help={direction === 'payable' ? t('Jumlah yang masih harus dibayar per hari ini.', 'How much is still owed today.') : t('Jumlah yang belum dikembalikan per hari ini.', 'How much is still outstanding today.')} />
    {/if}
    <Select bind:value={method} label={t('Metode', 'Method')} options={(Object.keys(LOAN_METHOD_LABEL) as LoanMethod[]).map((m) => ({ value: m, label: methodLabel(m) }))} />
    {#if method !== 'none'}
      <Input type="number" inputmode="decimal" step="0.01" min={0} max={100} bind:value={rate} label={t('Bunga per tahun (%)', 'Annual interest (%)')} error={errors.rate} />
    {/if}
    <Input type="number" inputmode="numeric" min={1} max={600} bind:value={term} label={t('Jangka waktu (bulan)', 'Term (months)')} error={errors.term} help={t('Atau isi kolom Cicilan per bulan.', 'Or enter a monthly instalment below.')} />
    <AmountField bind:value={instalment} label={t('Cicilan per bulan (opsional)', 'Monthly instalment (optional)')} />
    <Select bind:value={dueDay} label={t('Jatuh tempo tiap tanggal', 'Due day each month')} options={Array.from({ length: 31 }, (_, i) => ({ value: i + 1, label: i === 30 ? t('31 (akhir bulan)', '31 (end of month)') : String(i + 1) }))} />
    {#if !loan}<Input type="date" bind:value={start} label={t('Tanggal mulai', 'Start date')} max={session.today} error={errors.start} />{/if}
    <Select bind:value={payAcc} label={direction === 'payable' ? t('Bayar dari dompet', 'Pay from account') : t('Dompet penerima cicilan', 'Receive into account')} options={[{ value: '', label: t('Pilih saat membayar', 'Choose when paying') }, ...accounts.map((a) => ({ value: a.id, label: a.name }))]} />
    <Input bind:value={note} label={t('Catatan', 'Note')} maxlength={200} />
    {#if preview}<p class="bd-caption bd-num" style="margin:0">{t('Perkiraan cicilan pertama', 'Estimated first instalment')} {formatMoney(preview, 'IDR')}</p>{/if}
  </div>
  {#snippet footer()}
    {#if loan}<Button variant="danger" disabled={loanTxCount(loan) > 0} onclick={() => (confirmDel = true)}>{t('Hapus', 'Delete')}</Button>{/if}
    <span class="bd-spacer"></span>
    <Button variant="primary" loading={busy} onclick={save}>{t('Simpan', 'Save')}</Button>
  {/snippet}
</Sheet>
<ConfirmDialog bind:open={confirmDel} title={t('Hapus pinjaman?', 'Delete loan?')} message={t('Pinjaman dan dompetnya akan dihapus. Penghapusan hanya bisa dilakukan jika belum ada catatan.', 'The loan and its account will be deleted. This is only possible when no records exist.')} confirmLabel={t('Hapus pinjaman', 'Delete')} danger onconfirm={del} />

<style>
  .lf {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .lf__chips {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
</style>
