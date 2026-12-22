<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Input from '$lib/ui/Input.svelte';
  import AmountField from '$lib/features/budgets/AmountField.svelte';
  import DraftBanner from '$lib/features/drafts/DraftBanner.svelte';
  import { clearDraft } from '$lib/features/drafts/drafts';
  import { persistDraft, resumeDraft, type FormSnapshot } from '$lib/features/drafts/snapshot';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { cardBill } from '$lib/stores/selectors';
  import { saveStatement, removeStatement, statementId } from '$lib/actions/card';
  import { formatDate, formatMoney } from '$lib/i18n/format';
  import { toast } from '$lib/stores/ui.svelte';
  import { t } from '$lib/i18n/lang.svelte';

  let { accountId, open = $bindable(false) }: { accountId: string; open?: boolean } = $props();
  const card = $derived(ledger.get('accounts', accountId));
  const bill = $derived(cardBill(accountId));
  const override = $derived(bill?.lastClose ? ledger.get('card_statements', statementId(accountId, bill.lastClose)) : undefined);
  let amount = $state(0);
  let min = $state(0);
  let due = $state('');
  let submitted = $state(false);
  let busy = $state(false);
  let wasOpen = false;

  // Draft (feedback 11): one draft per card statement, so a reload keeps the total typed in.
  const draftName = $derived(bill?.lastClose ? 'tagihan-kartu:' + accountId + ':' + bill.lastClose : '');
  let baseline: FormSnapshot = {};
  let hydrated = $state(false);
  let restored = $state(false);
  let loadToken = 0;

  function snapshot(): FormSnapshot {
    return { amount, min, due };
  }

  function resetForm() {
    submitted = false;
    amount = bill?.statementAmount ?? 0;
    min = bill?.minPayment ?? 0;
    due = bill?.dueDate ?? '';
    baseline = snapshot();
  }

  function applyDraft(d: FormSnapshot) {
    const s = { ...baseline, ...d };
    amount = Number(s.amount ?? 0);
    min = Number(s.min ?? 0);
    due = String(s.due ?? '');
  }

  function startNew() {
    resetForm();
    restored = false;
    hydrated = true;
    if (draftName) clearDraft(draftName);
  }

  $effect(() => {
    if (open && bill?.lastClose && draftName) {
      if (wasOpen) return;
      wasOpen = true;
      hydrated = false;
      restored = false;
      resetForm();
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
    if (draftName) clearDraft(draftName);
  });

  $effect(() => {
    if (!hydrated || !open || !draftName) return;
    persistDraft(draftName, snapshot(), baseline);
  });

  const errAmount = $derived(submitted && amount <= 0 ? t('Nominal harus lebih dari 0.', 'Amount must be greater than 0.') : '');
  const errDue = $derived(submitted && !due ? t('Isi tanggal jatuh tempo.', 'Due date is required.') : '');

  async function save() {
    submitted = true;
    if (!bill?.lastClose || amount <= 0 || !due) return;
    busy = true;
    try {
      await saveStatement({ accountId, periodEnd: bill.lastClose, amount, minPayment: min > 0 ? min : null, dueDate: due });
      toast(t('Tagihan bank dicatat', 'Bank statement recorded'), { tone: 'success' });
      clearDraft(draftName);
      open = false;
    } finally {
      busy = false;
    }
  }
  async function reset() {
    if (bill?.lastClose) await removeStatement(accountId, bill.lastClose);
    toast(t('Bendahara kembali memakai hasil hitung otomatis', 'Back to automatic calculation'));
    open = false;
  }
</script>

<Sheet bind:open title={t('Catat tagihan dari bank', 'Record bank statement')}>
  <div class="so">
    {#if restored}<DraftBanner onrestart={startNew} />{/if}
    {#if bill?.lastClose}
      <p class="bd-muted" style="margin:0">{t('Tagihan', 'Bill for')} {card?.name} {t('dicetak pada', 'printed')} {formatDate(bill.lastClose)}. {t('Hasil hitung otomatis:', 'Automatic amount:')} {formatMoney(override ? 0 : bill.statementAmount, card?.currency ?? 'IDR')}.</p>
      <AmountField bind:value={amount} label={t('Total tagihan', 'Total bill')} currency={card?.currency ?? 'IDR'} error={errAmount} autofocus />
      <AmountField bind:value={min} label={t('Pembayaran minimum', 'Minimum payment')} currency={card?.currency ?? 'IDR'} help={t('Kosongkan kolom ini untuk memakai hasil hitung otomatis.', 'Leave empty to use the automatic amount.')} />
      <Input type="date" bind:value={due} label={t('Jatuh tempo', 'Due date')} error={errDue} />
    {:else}
      <p class="bd-muted">{t('Belum ada tanggal cetak tagihan yang sudah lewat.', 'No statement date has passed yet.')}</p>
    {/if}
  </div>
  {#snippet footer()}
    {#if override}<Button variant="ghost" onclick={reset}>{t('Pakai hasil hitung otomatis', 'Use automatic amount')}</Button>{/if}
    <span class="bd-spacer"></span>
    <Button variant="primary" loading={busy} disabled={!bill?.lastClose} onclick={save}>{t('Simpan', 'Save')}</Button>
  {/snippet}
</Sheet>

<style>
  .so {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
</style>
