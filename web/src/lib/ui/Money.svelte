<script lang="ts">
  import { formatMoney } from '$lib/i18n/format';
  let {
    amount, currency = 'IDR', compact = false, sign = false, tone = 'neutral', class: cls = ''
  }: { amount: number; currency?: string; compact?: boolean; sign?: boolean; tone?: 'auto' | 'neutral' | 'income' | 'expense' | 'transfer'; class?: string } = $props();
  const t = $derived(tone === 'auto' ? (amount > 0 ? 'income' : 'expense') : tone);
</script>

<span class="bd-num bd-amount bd-amount--{t === 'neutral' ? 'expense' : t} {cls}">{formatMoney(amount, currency, { sign, compact })}</span>
