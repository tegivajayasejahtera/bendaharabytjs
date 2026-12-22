<script lang="ts">
  import Badge from '$lib/ui/Badge.svelte';
  import Button from '$lib/ui/Button.svelte';
  import { formatMoney, formatDate } from '$lib/i18n/format';
  import { flyIn, stagger } from '$lib/motion/transitions';
  import { t } from '$lib/i18n/lang.svelte';

  interface Row { k: number; dueDate: string; instalment: number; principal: number; interest: number; balanceAfter: number; status: string }
  let { rows, onpay }: { rows: Row[]; onpay?: (k: number) => void } = $props();

  let all = $state(false);
  const firstOpen = $derived(Math.max(0, rows.findIndex((r) => r.status !== 'lunas' && r.status !== 'sebelum_dicatat')));
  const from = $derived(all ? 0 : Math.max(0, firstOpen - 2));
  const shown = $derived(all ? rows : rows.slice(from, from + 12));
  const label = (s: string) => ({ lunas: t('Lunas', 'Paid'), telat: t('Telat', 'Overdue'), segera: t('Segera', 'Due soon'), akan_datang: t('Akan datang', 'Upcoming'), sebelum_dicatat: t('Sebelum dicatat', 'Before records') })[s] ?? s;
  const tone = (s: string) => (s === 'lunas' ? 'success' : s === 'telat' ? 'error' : s === 'segera' ? 'warning' : 'neutral') as 'success' | 'error' | 'warning' | 'neutral';
</script>

<div class="bd-card" data-testid="loan-schedule">
  {#each shown as r, n (r.k)}
    <div class="sc" class:sc--dim={r.status === 'sebelum_dicatat'} in:flyIn={{ y: 6, delay: stagger(n, 20) }}>
      <div class="sc__top">
        <span class="sc__k bd-num">#{r.k}</span>
        <span class="sc__date">{formatDate(r.dueDate)}</span>
        <span class="bd-spacer"></span>
        <strong class="bd-num">{formatMoney(r.instalment, 'IDR')}</strong>
      </div>
      <div class="sc__bot">
        <span class="bd-caption bd-num">{t('Pokok', 'Principal')} {formatMoney(r.principal, 'IDR')} · {t('Bunga', 'Interest')} {formatMoney(r.interest, 'IDR')}</span>
        <span class="bd-spacer"></span>
        <Badge tone={tone(r.status)}>{label(r.status)}</Badge>
      </div>
      <div class="sc__bot">
        <span class="bd-caption bd-num">{t('Sisa pokok', 'Remaining principal')} {formatMoney(r.balanceAfter, 'IDR')}</span>
        <span class="bd-spacer"></span>
        {#if onpay && r.status !== 'lunas' && r.status !== 'sebelum_dicatat' && r.k === rows[firstOpen]?.k}<Button size="sm" variant="ghost" onclick={() => onpay(r.k)}>{t('Bayar', 'Pay')}</Button>{/if}
      </div>
    </div>
  {/each}
</div>
{#if rows.length > 12}
  <div style="margin-top:var(--space-2)"><Button size="sm" variant="ghost" onclick={() => (all = !all)}>{all ? t('Tampilkan jadwal ringkas', 'Collapse schedule') : t('Tampilkan semua (', 'Show all (') + rows.length + ')'}</Button></div>
{/if}

<style>
  .sc {
    padding: var(--space-3) var(--space-4);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .sc + .sc {
    border-top: var(--border-width) solid var(--color-border);
  }
  .sc--dim {
    opacity: 0.55;
  }
  .sc__top,
  .sc__bot {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .sc__k {
    font-weight: 600;
    min-width: 32px;
  }
  .sc__date {
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
  }
</style>
