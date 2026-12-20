<script lang="ts">
  import InstallHint from '$lib/ui/InstallHint.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { cashTotal } from '$lib/stores/selectors';
  import { formatMoney } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  let { data = $bindable() }: { data?: unknown } = $props();
  void data;
  export function validate(): string | null {
    return null;
  }
  export async function commit() {}

  const stats = $derived([
    [t('Akun', 'Accounts'), ledger.accounts.filter((a) => ['cash', 'bank', 'ewallet'].includes(a.kind) && !a.archived).length],
    [t('Kartu kredit', 'Credit cards'), ledger.accounts.filter((a) => a.kind === 'credit_card').length],
    [t('Hutang & piutang', 'Loans & receivables'), ledger.loans.length],
    [t('Anggaran', 'Budgets'), ledger.budgets.filter((b) => b.month === '*').length],
    [t('Tagihan rutin', 'Recurring bills'), ledger.recurring.length],
    [t('Tujuan', 'Goals'), ledger.goals.length]
  ] as [string, number][]);
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <div class="bd-card bd-card--pad" style="text-align:center">
    <div class="bd-caption">{t('Saldo kas awal', 'Opening cash balance')}</div>
    <div class="bd-hero-num" data-testid="wizard-total">{formatMoney(cashTotal(), 'IDR')}</div>
  </div>
  <div class="bd-card">
    {#each stats as [label, n] (label)}
      <div class="bd-item" style="cursor:default"><span class="bd-item__body"><span class="bd-item__title">{label}</span></span><span class="bd-item__value">{n}</span></div>
    {/each}
  </div>
  <InstallHint />
  <p class="bd-muted">{t('Semua ini bisa diubah kapan saja lewat Lainnya, atau Pengaturan > Ulangi panduan.', 'Everything can be changed any time via More, or Settings > Rerun setup.')}</p>
</div>
