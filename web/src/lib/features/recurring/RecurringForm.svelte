<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Switch from '$lib/ui/Switch.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import AmountField from '$lib/features/budgets/AmountField.svelte';
  import DraftBanner from '$lib/features/drafts/DraftBanner.svelte';
  import { clearDraft } from '$lib/features/drafts/drafts';
  import { draftKey, persistDraft, resumeDraft, type FormSnapshot } from '$lib/features/drafts/snapshot';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { saveRecurring, removeRecurring } from '$lib/actions/recurring';
  import { isoWeekday } from '$domain/date.js';
  import { FREQ_LABEL } from '$lib/i18n/strings';
  import { monthNames, weekdayNames } from '$lib/i18n/format';
  import { haptic } from '$lib/motion/haptics';
  import type { RecurringFreq, RecurringKind } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let { ruleId = null, open = $bindable(false), preset }: { ruleId?: string | null; open?: boolean; preset?: { name?: string; kind?: RecurringKind } } = $props();

  let name = $state('');
  let kind = $state<RecurringKind>('expense');
  let amount = $state(0);
  let account = $state('');
  let toAccount = $state('');
  let category = $state('');
  let freq = $state<RecurringFreq>('monthly');
  let interval = $state(1);
  let dom = $state(1);
  let weekday = $state(1);
  let moy = $state(1);
  let start = $state('');
  let end = $state('');
  let remind = $state(3);
  let active = $state(true);
  let submitted = $state(false);
  let busy = $state(false);
  let confirmDel = $state(false);
  let wasOpen = false;

  // Draft (feedback 11): the sheet reopens with the rule the member was still filling in.
  const draftName = $derived(draftKey('tagihan', ruleId));
  let baseline: FormSnapshot = {};
  let hydrated = $state(false);
  let restored = $state(false);
  let loadToken = 0;

  const accounts = $derived(ledger.accounts.filter((a) => !a.archived && ['cash', 'bank', 'ewallet', 'credit_card'].includes(a.kind)));
  const cur = $derived(ledger.account(account)?.currency ?? 'IDR');
  const cats = $derived.by(() => {
    const k = kind === 'income' ? 'income' : 'expense';
    const out: { value: string; label: string }[] = [];
    for (const p of ledger.categories.filter((c) => c.kind === k && !c.parent_id && !c.archived)) {
      out.push({ value: p.id, label: p.name });
      for (const c of ledger.categories.filter((x) => x.parent_id === p.id && !x.archived)) out.push({ value: c.id, label: '\u2003' + c.name });
    }
    return out;
  });

  function snapshot(): FormSnapshot {
    return { name, kind, amount, account, toAccount, category, freq, interval, dom, weekday, moy, start, end, remind, active };
  }

  function reset() {
    submitted = false;
    const r = ruleId ? ledger.get('recurring', ruleId) : undefined;
    const today = session.today;
    name = r?.name ?? preset?.name ?? '';
    kind = r?.kind ?? preset?.kind ?? 'expense';
    amount = r?.amount ?? 0;
    account = r?.account_id ?? accounts[0]?.id ?? '';
    toAccount = r?.to_account_id ?? '';
    category = r?.category_id ?? '';
    freq = r?.freq ?? 'monthly';
    interval = r?.interval ?? 1;
    dom = r?.day_of_month ?? Number(today.slice(8, 10));
    weekday = r?.weekday ?? isoWeekday(today);
    moy = r?.month_of_year ?? Number(today.slice(5, 7));
    start = r?.start_date ?? today;
    end = r?.end_date ?? '';
    remind = r?.remind_days ?? 3;
    active = r ? !!r.active : true;
    baseline = snapshot();
  }

  function applyDraft(d: FormSnapshot) {
    const s = { ...baseline, ...d };
    name = String(s.name ?? '');
    kind = (s.kind as RecurringKind) ?? 'expense';
    amount = Number(s.amount ?? 0);
    account = String(s.account ?? '');
    toAccount = String(s.toAccount ?? '');
    category = String(s.category ?? '');
    freq = (s.freq as RecurringFreq) ?? 'monthly';
    interval = Number(s.interval ?? 1);
    dom = Number(s.dom ?? 1);
    weekday = Number(s.weekday ?? 1);
    moy = Number(s.moy ?? 1);
    start = String(s.start ?? '');
    end = String(s.end ?? '');
    remind = Number(s.remind ?? 3);
    active = typeof s.active === 'boolean' ? s.active : true;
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

  $effect(() => {
    // keep category valid when the kind changes
    if (kind === 'transfer') category = '';
    else if (category && !cats.some((c) => c.value === category)) category = '';
  });

  const errors = $derived({
    name: submitted && !name.trim() ? t('Nama wajib diisi.', 'Name is required.') : '',
    amount: submitted && amount <= 0 ? t('Nominal harus lebih dari 0.', 'Amount must be greater than 0.') : '',
    account: submitted && !account ? t('Pilih dompet.', 'Choose an account.') : '',
    to: submitted && kind === 'transfer' && (!toAccount || toAccount === account) ? t('Pilih dompet tujuan yang berbeda dari dompet sumber.', 'Choose a different destination account.') : '',
    cat: submitted && kind !== 'transfer' && !category ? t('Pilih kategori.', 'Choose a category.') : '',
    end: submitted && end && end < start ? t('Tanggal berakhir tidak boleh lebih awal dari tanggal mulai.', 'End date must be after the start date.') : ''
  });
  const invalid = $derived(Object.values(errors).some(Boolean));

  async function save() {
    submitted = true;
    if (!name.trim() || amount <= 0 || !account || (kind === 'transfer' && (!toAccount || toAccount === account)) || (kind !== 'transfer' && !category) || (end && end < start)) {
      haptic('error');
      return;
    }
    busy = true;
    try {
      const old = ruleId ? ledger.get('recurring', ruleId) : undefined;
      await saveRecurring({
        ...(ruleId ? { id: ruleId } : {}),
        name: name.trim().slice(0, 60), kind, amount, account_id: account, to_account_id: kind === 'transfer' ? toAccount : null,
        category_id: kind === 'transfer' ? null : category, member_id: old?.member_id ?? session.memberId, note: old?.note ?? '',
        freq, interval: Math.min(24, Math.max(1, Math.round(interval) || 1)),
        day_of_month: freq === 'monthly' || freq === 'yearly' ? dom : null, weekday: freq === 'weekly' ? weekday : null, month_of_year: freq === 'yearly' ? moy : null,
        start_date: start, end_date: end || null, remind_days: Math.min(30, Math.max(0, Math.round(remind) || 0)), skipped_dates: old?.skipped_dates ?? [], active: active ? 1 : 0
      });
      haptic('success');
      toast(ruleId ? t('Tagihan diperbarui', 'Bill updated') : t('Tagihan ditambahkan', 'Bill added'), { tone: 'success' });
      clearDraft(draftName);
      open = false;
    } finally {
      busy = false;
    }
  }
  async function del() {
    if (ruleId) await removeRecurring(ruleId);
    open = false;
  }
  const kinds: { id: RecurringKind; label: string }[] = $derived([{ id: 'expense', label: t('Pengeluaran', 'Expense') }, { id: 'income', label: t('Pemasukan', 'Income') }, { id: 'transfer', label: t('Transfer', 'Transfer') }]);
  const weekdayOptions = $derived(weekdayNames(false).map((w, i) => ({ value: i + 1, label: w })));
  const monthOptions = $derived(monthNames(false).map((m, i) => ({ value: i + 1, label: m })));
</script>

<Sheet bind:open title={ruleId ? t('Ubah tagihan', 'Edit bill') : t('Tambah tagihan', 'Add bill')}>
  <div class="rf">
    {#if restored}<DraftBanner onrestart={startNew} />{/if}
    <Input bind:value={name} label={t('Nama', 'Name')} placeholder={t('Listrik PLN', 'Electricity bill')} maxlength={60} error={errors.name} />
    <div class="rf__chips" role="group" aria-label={t('Jenis', 'Type')}>
      {#each kinds as k (k.id)}<button type="button" class="bd-chip" aria-pressed={kind === k.id} onclick={() => (kind = k.id)}>{k.label}</button>{/each}
    </div>
    <AmountField bind:value={amount} label={t('Nominal', 'Amount')} currency={cur} error={errors.amount} />
    <Select bind:value={account} label={kind === 'income' ? t('Dompet penerima', 'Into account') : t('Dompet sumber', 'From account')} error={errors.account} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
    {#if kind === 'transfer'}
      <Select bind:value={toAccount} label={t('Dompet tujuan', 'To account')} placeholder={t('Pilih dompet', 'Choose account')} error={errors.to} options={accounts.filter((a) => a.id !== account).map((a) => ({ value: a.id, label: a.name }))} />
    {:else}
      <Select bind:value={category} label={t('Kategori', 'Category')} placeholder={t('Pilih kategori', 'Choose category')} error={errors.cat} options={cats} />
    {/if}
    <Select bind:value={freq} label={t('Frekuensi', 'Frequency')} options={(Object.keys(FREQ_LABEL) as RecurringFreq[]).map((f) => ({ value: f, label: t(FREQ_LABEL[f], ({ daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' } as Record<string, string>)[f] ?? FREQ_LABEL[f]) }))} />
    <Input type="number" inputmode="numeric" bind:value={interval} label={t('Setiap', 'Every')} min={1} max={24} help={t('Setiap ' + (interval || 1) + ' ' + (freq === 'daily' ? 'hari' : freq === 'weekly' ? 'minggu' : freq === 'monthly' ? 'bulan' : 'tahun'), 'Every ' + (interval || 1) + ' ' + (freq === 'daily' ? 'day' : freq === 'weekly' ? 'week' : freq === 'monthly' ? 'month' : 'year'))} />
    {#if freq === 'weekly'}
      <Select bind:value={weekday} label={t('Hari', 'Day')} options={weekdayOptions} />
    {/if}
    {#if freq === 'yearly'}
      <Select bind:value={moy} label={t('Bulan', 'Month')} options={monthOptions} />
    {/if}
    {#if freq === 'monthly' || freq === 'yearly'}
      <Select bind:value={dom} label={t('Tanggal', 'Date')} help={t('Tanggal 31 berarti akhir bulan.', 'Day 31 means the end of the month.')} options={Array.from({ length: 31 }, (_, i) => ({ value: i + 1, label: i === 30 ? t('31 (akhir bulan)', '31 (end of month)') : String(i + 1) }))} />
    {/if}
    <Input type="date" bind:value={start} label={t('Tanggal mulai', 'Start')} />
    <Input type="date" bind:value={end} label={t('Tanggal berakhir (opsional)', 'End (optional)')} error={errors.end} />
    <Input type="number" inputmode="numeric" bind:value={remind} label={t('Pengingat (hari sebelum jatuh tempo)', 'Remind (days before)')} min={0} max={30} />
    <Switch bind:checked={active} label={t('Aktif', 'Active')} help={t('Jadwal nonaktif tidak masuk daftar tagihan yang perlu dibayar.', 'Inactive schedules do not appear in the bill list.')} />
  </div>
  {#snippet footer()}
    {#if ruleId}<Button variant="danger" onclick={() => (confirmDel = true)}>{t('Hapus tagihan', 'Delete')}</Button>{/if}
    <span class="bd-spacer"></span>
    <Button variant="primary" loading={busy} disabled={submitted && invalid} onclick={save}>{t('Simpan', 'Save')}</Button>
  {/snippet}
</Sheet>
<ConfirmDialog bind:open={confirmDel} title={t('Hapus tagihan?', 'Delete bill?')} message={t('Bendahara akan menghapus jadwal ' + name + '. Catatan yang sudah dibuat tetap ada.', 'Schedule for ' + name + ' will be deleted. Records already created stay.')} confirmLabel={t('Hapus tagihan', 'Delete')} danger onconfirm={del} />

<style>
  .rf {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .rf__chips {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
</style>
