<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import Textarea from '$lib/ui/Textarea.svelte';
  import { featureComponent } from '$lib/features/registry';
  import { t } from '$lib/i18n/lang.svelte';

  let {
    open = $bindable(false), kind, note = $bindable(''), tagIds = $bindable([]), txId, feeText = $bindable(''), accCur, typedCur,
    rateTypedText = $bindable(''), rateAccText = $bindable(''), autoRateTyped, autoRateAcc, rateMissing = false
  }: {
    open?: boolean; kind: 'expense' | 'income' | 'transfer'; note?: string; tagIds?: string[]; txId: string; feeText?: string; accCur: string; typedCur: string;
    rateTypedText?: string; rateAccText?: string; autoRateTyped: number | null; autoRateAcc: number | null; rateMissing?: boolean;
  } = $props();

  const TagPicker = $derived(featureComponent('tags', 'TagPicker'));
  const ReceiptStrip = $derived(featureComponent('receipts', 'ReceiptStrip'));
  const showTyped = $derived(typedCur !== 'IDR');
  const showAcc = $derived(accCur !== 'IDR' && accCur !== typedCur);
  const fmtRate = (n: number | null) => (n === null ? '' : String(n).replace('.', ','));
</script>

<Sheet bind:open title={t('Detail', 'Details')}>
  <div class="bd-page" style="gap:var(--space-4)">
    <Textarea label={t('Catatan', 'Note')} bind:value={note} maxlength={500} rows={2} placeholder={t('Contoh: Nasi campur', 'Example: Nasi campur')} />
    {#if kind === 'transfer'}
      <MoneyInput label={t('Biaya transfer (' + accCur + ')', 'Transfer fee (' + accCur + ')')} bind:value={feeText} currency={accCur} help={t('Bendahara mencatat biaya transfer sebagai pengeluaran dalam kategori untuk biaya administrasi dan bunga.', 'Recorded as an Admin Fees & Interest expense.')} />
    {/if}
    {#if showTyped}
      <MoneyInput
        label={t('Kurs ' + typedCur + ' ke rupiah', typedCur + ' to rupiah rate')} bind:value={rateTypedText} decimals={4} placeholder={fmtRate(autoRateTyped) || t('Isi kurs', 'Enter rate')}
        required={rateMissing && autoRateTyped === null}
        help={autoRateTyped === null ? t('Kurs belum tersedia. Isi kurs secara manual.', 'No rate available yet, enter it manually.') : t('Kosongkan untuk memakai kurs terakhir.', 'Leave empty to use the latest rate.')}
      />
    {/if}
    {#if showAcc}
      <MoneyInput label={t('Kurs ' + accCur + ' ke rupiah', accCur + ' to rupiah rate')} bind:value={rateAccText} decimals={4} placeholder={fmtRate(autoRateAcc) || t('Isi kurs', 'Enter rate')} help={autoRateAcc === null ? t('Kurs belum tersedia. Isi kurs secara manual.', 'No rate available yet, enter it manually.') : t('Kosongkan untuk memakai kurs terakhir.', 'Leave empty to use the latest rate.')} />
    {/if}
    {#if TagPicker && kind !== 'transfer'}
      <TagPicker bind:value={tagIds} />
    {/if}
    {#if ReceiptStrip}
      <ReceiptStrip {txId} editable={true} />
    {/if}
  </div>
  {#snippet footer()}
    <Button variant="primary" block onclick={() => (open = false)}>{t('Selesai', 'Done')}</Button>
  {/snippet}
</Sheet>
