<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { balance } from '$lib/stores/selectors';
  import { adjustBalance } from '$lib/actions/tx';
  import { toast } from '$lib/stores/ui.svelte';
  import { formatMoney } from '$lib/i18n/format';
  import { parseMinorText } from './moneytext';
  import { t } from '$lib/i18n/lang.svelte';

  let { open = $bindable(false), accountId }: { open?: boolean; accountId: string } = $props();
  const account = $derived(ledger.account(accountId));
  const current = $derived(account ? balance(accountId) : 0);
  let text = $state('');
  let error = $state('');
  $effect(() => {
    if (open) {
      text = '';
      error = '';
    }
  });
  const actual = $derived(parseMinorText(text, account?.currency ?? 'IDR'));
  const diff = $derived(actual === null ? null : actual - current);

  async function save() {
    if (actual === null) {
      error = t('Isi saldo sebenarnya.', 'Enter the actual balance.');
      return;
    }
    const done = await adjustBalance(accountId, actual);
    open = false;
    toast(done ? t('Saldo disesuaikan', 'Balance adjusted') : t('Saldo sudah sesuai', 'Balance already matches'), { tone: done ? 'success' : 'info' });
  }
</script>

<Sheet bind:open title={t('Sesuaikan saldo', 'Adjust balance')}>
  <div class="bd-page" style="gap:var(--space-4)">
    <p class="bd-muted">{t('Saldo di Bendahara saat ini:', 'Balance in Bendahara is currently')} <strong class="bd-num">{formatMoney(current, account?.currency ?? 'IDR')}</strong>. {t('Isi saldo sebenarnya. Bendahara mencatat selisih sebagai penyesuaian.', 'Enter the actual balance; the difference is recorded as an adjustment.')}</p>
    <MoneyInput label={t('Saldo sebenarnya', 'Actual balance')} bind:value={text} {error} currency={account?.currency ?? 'IDR'} autofocus />
    {#if diff !== null}<p class="bd-caption" data-testid="adjust-diff">{t('Selisih', 'Difference')} {formatMoney(diff, account?.currency ?? 'IDR', { sign: true })}</p>{/if}
  </div>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (open = false)}>{t('Batal', 'Cancel')}</Button>
    <span class="bd-spacer"></span>
    <Button variant="primary" onclick={save} data-testid="adjust-save">{t('Sesuaikan', 'Adjust')}</Button>
  {/snippet}
</Sheet>
