<script lang="ts">
  import { base } from '$app/paths';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Meter from '$lib/ui/Meter.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Skeleton from '$lib/ui/Skeleton.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { balanceBase, cycleStartDay, currentPeriod, periodOfMonth } from '$lib/stores/selectors';
  import { rangeTotals } from '$domain/v3-finance.js';
  import { repo } from '$lib/db/repo';
  import { toast } from '$lib/stores/ui.svelte';
  import { formatDate } from '$lib/i18n/format';
  import { kindLabel, money, errorText, canEditLedgerSettings } from './shared';
  import { t } from '$lib/i18n/lang.svelte';

  const MONTH_OPTIONS = [3, 6, 9, 12];
  const canEdit = $derived(canEditLedgerSettings());

  const months = $derived.by(() => {
    const v = Number(ledger.setting<number>('emergency_months') || 3);
    return MONTH_OPTIONS.includes(v) ? v : 3;
  });

  const liquidAccounts = $derived.by(() => {
    const out: { id: string; name: string; kind: string; balance: number }[] = [];
    for (const a of ledger.accounts) {
      if (a.archived || a.deleted_at) continue;
      if (!['cash', 'bank', 'ewallet'].includes(a.kind)) continue;
      const bal = balanceBase(a.id) ?? 0;
      if (bal > 0) out.push({ id: a.id, name: a.name, kind: a.kind, balance: bal });
    }
    return out.sort((x, y) => y.balance - x.balance);
  });
  const liquid = $derived(liquidAccounts.reduce((s, a) => s + a.balance, 0));

  const periods = $derived.by(() => {
    const cur = currentPeriod();
    const list: { key: string; start: string; end: string; expense: number }[] = [];
    let [y, m] = cur.monthKey.split('-').map(Number);
    for (let i = 0; i < 3; i++) {
      const mk = y + '-' + String(m).padStart(2, '0');
      const p = periodOfMonth(mk);
      const totals = rangeTotals(ledger.transactions, p.start, p.end);
      list.push({ key: mk, start: p.start, end: p.end, expense: totals.expense });
      m -= 1;
      if (m < 1) { m = 12; y -= 1; }
    }
    return list;
  });
  const cycleDay = $derived(cycleStartDay());
  const totalExpense = $derived(periods.reduce((s, p) => s + p.expense, 0));
  const avgExpense = $derived(Math.round(totalExpense / 3));
  const target = $derived(months * avgExpense);
  const pctRaw = $derived(target > 0 ? (liquid / target) * 100 : 0);
  const pctClamped = $derived(Math.max(0, Math.min(100, pctRaw)));
  const shortfall = $derived(Math.max(0, target - liquid));
  const surplus = $derived(Math.max(0, liquid - target));
  const monthsCovered = $derived(avgExpense > 0 ? liquid / avgExpense : null);
  const status = $derived<'accent' | 'ok' | 'warn' | 'over'>(target <= 0 ? 'accent' : liquid >= target ? 'ok' : pctRaw >= 50 ? 'warn' : 'over');

  let savingMonths = $state<number | null>(null);

  async function setMonths(m: number) {
    if (savingMonths !== null || m === months || !canEdit) return;
    savingMonths = m;
    try {
      await repo.save('settings', { id: 'L:emergency_months', member_id: null, key: 'emergency_months', value: m });
      toast(t('Target dana darurat sekarang ' + m + ' bulan.', 'Emergency fund target changed to ' + m + ' months.'), { tone: 'success' });
    } catch (e) {
      toast(errorText(e, t('Target dana darurat gagal disimpan.', 'Emergency fund target could not be saved.')), { tone: 'error' });
    } finally {
      savingMonths = null;
    }
  }

  function pctText(): string {
    if (target <= 0) return '0%';
    return Math.round(pctRaw) + '%';
  }
</script>

{#if !ledger.ready}
  <div class="v3-skel" role="status" aria-label={t('Memuat dana darurat…', 'Loading emergency fund…')}>
    <Skeleton variant="block" height="120px" />
    <Skeleton variant="block" height="88px" />
  </div>
{:else}
  <div class="vw-stack">
    <section class="v3-hero" aria-label={t('Ringkasan dana darurat', 'Emergency fund summary')}>
      <span class="v3-hero__eyebrow">{t('Dana darurat', 'Emergency fund')}</span>
      <span class="v3-hero__num">{money(liquid)}</span>
      <p class="v3-hero__sub">{t('Jumlah saldo positif dari dompet tunai, bank, dan e-wallet.', 'Positive balances of cash, bank, and e-wallet accounts.')}</p>
      <div class="v3-hero__chips">
        <span class="v3-hero__chip"><Icon name="target" size="sm" /> {t('Target ' + months + ' bulan', 'Target ' + months + ' months')}</span>
        <span class="v3-hero__chip"><Icon name="wallet" size="sm" /> {t('Target dana ', 'Fund target ')}{money(target)}</span>
        {#if monthsCovered !== null}
          <span class="v3-hero__chip"><Icon name="clock" size="sm" /> {t('Cukup untuk ', 'Covers ')}{monthsCovered.toLocaleString('id-ID', { maximumFractionDigits: 1 })} {t('bulan', 'months')}</span>
        {/if}
      </div>
    </section>

    <section class="v3-card v3-card--pad vw-section" aria-label={t('Target dana darurat', 'Emergency fund target')}>
      <div class="vw-sechead">
        <h2 class="v3-sectitle">{t('Target ' + months + ' bulan pengeluaran', 'Target of ' + months + ' months of expenses')}</h2>
        <span class="v3-note">{pctText()} {t('tercapai', 'reached')}</span>
      </div>
      <Meter value={pctClamped} max={100} status={status} label={t('Pencapaian target dana darurat: ' + pctText(), 'Emergency fund coverage ' + pctText())} />
      <div class="vw-totalline">
        <span>{t('Terkumpul ', 'Collected ')}{money(liquid)}{t(' dari target ', ' of the ')}{money(target)}</span>
        <span>
          {#if target > 0 && liquid >= target}
            {t('Surplus', 'Surplus')} {money(surplus)}
          {:else if target > 0}
            {t('Kurang', 'Short by')} {money(shortfall)}
          {:else}
            {t('Target belum bisa dihitung', 'Target cannot be calculated yet')}
          {/if}
        </span>
      </div>
      <div class="vw-settingrow" style="border-top:0;padding-top:0">
        <div class="vw-settingrow__body">
          <span class="vw-settingrow__title">{t('Jumlah bulan untuk target', 'Target months')}</span>
          <span class="v3-hint">{t('Pilih jumlah bulan pengeluaran untuk target. Bendahara menghitung dana siap pakai dari saldo positif dompet tunai, bank, dan e-wallet.', 'Choose how many months of expenses to reserve. Available funds are calculated from positive balances of cash, bank, and e-wallet wallets.')}</span>
        </div>
        <div class="vw-monthpick" role="group" aria-label={t('Jumlah bulan untuk target dana darurat', 'Emergency fund target months')}>
          {#each MONTH_OPTIONS as m (m)}
            <button type="button" class="vw-monthpick__btn" aria-pressed={months === m} disabled={savingMonths !== null || !canEdit} onclick={() => setMonths(m)}>
              {savingMonths === m ? '…' : t(m + ' bln', m + ' mo')}
            </button>
          {/each}
        </div>
      </div>
      {#if !canEdit}
        <p class="v3-note">{t('Hanya Owner ruang yang dapat mengubah target dana darurat.', 'Only the space Owner can change the emergency fund target.')}</p>
      {/if}
      {#if avgExpense === 0}
        <Alert tone="info" title={t('Belum ada pengeluaran tercatat', 'No expenses recorded yet')}>{t('Rata-rata pengeluaran dalam 3 periode terakhir masih Rp 0. Karena itu, targetnya Rp 0. Catat pengeluaran agar target lebih akurat.', 'The average expense over the last 3 periods is still Rp 0, so the target is calculated as Rp 0. Record expenses to make the target more accurate.')}</Alert>
      {/if}
    </section>

    <div class="vw-extras">
      <section class="v3-card v3-card--pad vw-section" aria-label={t('Perhitungan dana darurat', 'Emergency fund calculation')}>
        <h2 class="v3-sectitle v3-sectitle--sm">{t('Perhitungan', 'Calculation')}</h2>
        <div class="vw-kv"><span>{t('Rata-rata pengeluaran bulanan', 'Average monthly expenses')}</span><span>{money(avgExpense)}</span></div>
        <div class="vw-kv"><span>{t('Target', 'Target')} ({months} × {t('rata-rata', 'average')})</span><span>{money(target)}</span></div>
        <div class="vw-kv"><span>{t('Dana siap pakai', 'Available funds')}</span><span>{money(liquid)}</span></div>
        <div class="v3-divider"></div>
        <span class="v3-note">{t('Pengeluaran 3 periode terakhir · siklus mulai tanggal ', 'Expenses over the last 3 periods · cycle starts on day ')}{cycleDay}</span>
        {#each periods as p (p.key)}
          <div class="vw-periodrow">
            <span>{formatDate(p.start, { short: true })} – {formatDate(p.end)}</span>
            <span>{money(p.expense)}</span>
          </div>
        {/each}
      </section>

      <section class="v3-card v3-card--pad vw-section" aria-label={t('Saldo siap pakai', 'Liquid balances')}>
        <div class="vw-sechead">
          <h2 class="v3-sectitle v3-sectitle--sm">{t('Saldo siap pakai', 'Liquid balances')}</h2>
          <a class="bd-link" href={base + '/akun'}>{t('Kelola dompet', 'Manage wallets')}</a>
        </div>
        {#if liquidAccounts.length === 0}
          <p class="v3-quiet">{t('Belum ada saldo positif di dompet tunai, bank, atau e-wallet.', 'No positive balance in cash, bank, or e-wallet accounts yet.')}</p>
        {:else}
          {#each liquidAccounts as a (a.id)}
            <div class="vw-periodrow">
              <span>{a.name} · {kindLabel(a.kind)}</span>
              <span>{money(a.balance)}</span>
            </div>
          {/each}
        {/if}
        <p class="v3-note">{t('Hanya saldo positif yang dihitung. Saldo negatif dan kartu kredit tidak termasuk dana darurat.', 'Only positive balances are counted. Negative balances and credit cards are not part of the emergency fund.')}</p>
      </section>
    </div>
  </div>
{/if}
