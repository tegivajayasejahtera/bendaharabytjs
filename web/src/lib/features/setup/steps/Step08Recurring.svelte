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
  import { addMonths, lastDayOfMonth } from '$domain/date.js';
  import { parseMinorText } from '$lib/features/accounts/moneytext';
  import { formatMoney, weekdayOf, WEEKDAYS } from '$lib/i18n/format';
  import { FREQ_LABEL } from '$lib/i18n/strings';
  import { dayOptions } from '../shared';
  import type { RecurringFreq } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  const FREQ_EN: Record<string, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' };
  const WEEKDAYS_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  interface Row { key: string; name: string; kind: 'expense' | 'income'; amount: string; account: string; category: string; freq: RecurringFreq; day: string; weekday: string; month: string }
  let { data = $bindable() }: { data?: { rows: Row[] } } = $props();
  if (!data) data = { rows: [] };
  const existing = $derived(ledger.recurring);
  const accountOptions = $derived(ledger.accounts.filter((a) => ['cash', 'bank', 'ewallet', 'credit_card'].includes(a.kind) && !a.archived).map((a) => ({ value: a.id, label: a.name })));
  const catOptions = (kind: 'expense' | 'income') => {
    const out: { value: string; label: string }[] = [];
    for (const p of ledger.categories.filter((c) => c.kind === kind && !c.parent_id && !c.archived)) {
      out.push({ value: p.id, label: p.name });
      for (const c of ledger.categories.filter((x) => x.parent_id === p.id && !x.archived)) out.push({ value: c.id, label: '\u00a0\u00a0' + c.name });
    }
    return out;
  };
  const findCat = (kind: 'expense' | 'income', name: string) => ledger.categories.find((c) => c.kind === kind && c.name === name && !c.archived)?.id ?? catOptions(kind)[0]?.value ?? '';
  const QUICK = $derived<{ label: string; kind: 'expense' | 'income'; cat: string }[]>([
    { label: t('Listrik', 'Electricity'), kind: 'expense', cat: 'Listrik' }, { label: t('Air', 'Water'), kind: 'expense', cat: 'Air' }, { label: t('Internet', 'Internet'), kind: 'expense', cat: 'Internet' },
    { label: t('Pulsa', 'Phone credit'), kind: 'expense', cat: 'Pulsa & Data' }, { label: t('BPJS', 'BPJS'), kind: 'expense', cat: 'BPJS' }, { label: t('Sewa', 'Rent'), kind: 'expense', cat: 'Sewa' }, { label: t('Gaji', 'Salary'), kind: 'income', cat: 'Gaji' }
  ]);
  const firstAccount = () => accountOptions[0]?.value ?? '';
  const blank = (name = '', kind: 'expense' | 'income' = 'expense', cat = ''): Row => ({
    key: uuidv7(), name, kind, amount: '', account: firstAccount(), category: cat ? findCat(kind, cat) : (catOptions(kind)[0]?.value ?? ''), freq: 'monthly', day: String(Number(session.today.slice(8))), weekday: String(weekdayOf(session.today)), month: String(Number(session.today.slice(5, 7)))
  });
  let error = $state('');
  let rowErr = $state<Record<string, string>>({});
  const weekdayOptions = $derived(WEEKDAYS.map((w, i) => ({ value: String(i + 1), label: t(w, WEEKDAYS_EN[i] ?? w) })));
  const monthOptions = $derived(['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'].map((m, i) => ({ value: String(i + 1), label: t(m, ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][i]) })));

  export function validate(): string | null {
    rowErr = {};
    error = '';
    for (const r of data!.rows) {
      const a = parseMinorText(r.amount, 'IDR');
      if (!r.name.trim()) rowErr[r.key] = t('Nama wajib diisi.', 'Name is required.');
      else if (!a || a <= 0) rowErr[r.key] = t('Nominal harus lebih dari 0.', 'Amount must be greater than 0.');
      else if (!r.account) rowErr[r.key] = t('Pilih dompet.', 'Choose an account.');
      else if (!r.category) rowErr[r.key] = t('Pilih kategori.', 'Choose a category.');
      else if (r.freq === 'monthly' && !(Number(r.day) >= 1 && Number(r.day) <= 31)) rowErr[r.key] = t('Pilih tanggal dari 1 sampai 31.', 'Date must be 1–31.');
    }
    return Object.keys(rowErr).length ? t('Periksa baris yang ditandai.', 'Check the highlighted rows.') : null;
  }

  function startDate(r: Row): string {
    const today = session.today;
    if (r.freq === 'monthly') {
      const d = Number(r.day);
      const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
      const day = Math.min(d, lastDayOfMonth(y, m));
      const cand = today.slice(0, 8) + String(day).padStart(2, '0');
      return cand >= today ? cand : addMonths(today.slice(0, 8) + '01', 1).slice(0, 8) + String(Math.min(d, 28)).padStart(2, '0');
    }
    return today;
  }

  export async function commit() {
    await repo.batch(
      data!.rows.map((r) => ({
        entity: 'recurring' as const,
        id: uuidv7(),
        data: {
          name: r.name.trim(), kind: r.kind, amount: parseMinorText(r.amount, 'IDR'), account_id: r.account, category_id: r.category, member_id: session.memberId, freq: r.freq, interval: 1,
          day_of_month: r.freq === 'monthly' || r.freq === 'yearly' ? Number(r.day) : null, weekday: r.freq === 'weekly' ? Number(r.weekday) : null,
          month_of_year: r.freq === 'yearly' ? Number(r.month) : null, start_date: startDate(r), remind_days: 3, active: 1, note: ''
        }
      }))
    );
    data!.rows = [];
  }
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <p class="bd-muted">{t('Opsional. Tambahkan tagihan dan pemasukan rutin. Bendahara menampilkan daftarnya untuk dibayar atau dicatat.', 'Optional. Record recurring bills and income; they will appear as a list ready to pay.')}</p>
  {#if existing.length}
    <div class="bd-card">
      {#each existing as r (r.id)}
        <div class="bd-item" style="cursor:default"><span class="bd-item__body"><span class="bd-item__title">{r.name}</span><span class="bd-item__sub">{t(FREQ_LABEL[r.freq], FREQ_EN[r.freq] ?? FREQ_LABEL[r.freq])}</span></span><span class="bd-item__value bd-amount">{formatMoney(r.amount, 'IDR')}</span></div>
      {/each}
    </div>
  {/if}
  <div class="bd-chips" aria-label={t('Pilihan cepat', 'Quick picks')}>
    {#each QUICK as q (q.label)}<button type="button" class="bd-chip" onclick={() => data!.rows.push(blank(q.label, q.kind, q.cat))}>+ {q.label}</button>{/each}
  </div>
  {#each data.rows as r, i (r.key)}
    <RowCard title={t('Transaksi rutin ' + (existing.length + i + 1), 'Recurring ' + (existing.length + i + 1))} onremove={() => (data!.rows = data!.rows.filter((x) => x.key !== r.key))}>
      <Input label={t('Nama', 'Name')} bind:value={r.name} error={rowErr[r.key]} placeholder={t('Contoh: Listrik PLN', 'Example: PLN electricity')} />
      <div class="bd-grid-2">
        <Select label={t('Jenis', 'Type')} bind:value={r.kind} options={[{ value: 'expense', label: t('Pengeluaran', 'Expense') }, { value: 'income', label: t('Pemasukan', 'Income') }]} onchange={() => (r.category = catOptions(r.kind)[0]?.value ?? '')} />
        <MoneyInput label={t('Nominal', 'Amount')} bind:value={r.amount} />
      </div>
      <Select label={t('Dompet', 'Account')} bind:value={r.account} options={accountOptions} />
      <Select label={t('Kategori', 'Category')} bind:value={r.category} options={catOptions(r.kind)} />
      <Select label={t('Frekuensi', 'Frequency')} bind:value={r.freq} options={(['daily', 'weekly', 'monthly', 'yearly'] as RecurringFreq[]).map((f) => ({ value: f, label: t(FREQ_LABEL[f], FREQ_EN[f] ?? FREQ_LABEL[f]) }))} />
      {#if r.freq === 'monthly'}<Select label={t('Setiap tanggal', 'On day')} bind:value={r.day} options={dayOptions()} />{/if}
      {#if r.freq === 'weekly'}<Select label={t('Hari dalam minggu', 'On weekday')} bind:value={r.weekday} options={weekdayOptions} />{/if}
      {#if r.freq === 'yearly'}
        <div class="bd-grid-2"><Select label={t('Bulan', 'Month')} bind:value={r.month} options={monthOptions} /><Select label={t('Tanggal', 'Day')} bind:value={r.day} options={dayOptions()} /></div>
      {/if}
    </RowCard>
  {/each}
  {#if error}<div class="bd-error" role="alert">{error}</div>{/if}
  <Button variant="secondary" icon="plus" onclick={() => data!.rows.push(blank())}>{t('Tambah transaksi rutin', 'Add bill')}</Button>
</div>
