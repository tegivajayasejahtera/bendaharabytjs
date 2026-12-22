<script lang="ts">
  import { onMount } from 'svelte';
  import { getMarketTicker } from '$lib/features/v3-wealth/api';
  import { t } from '$lib/i18n/lang.svelte';

  interface Tick {
    key: string;
    label: string;
    value: string;
    change: number | null;
  }

  let ticks = $state<Tick[]>([]);

  // Feed labels that are UI copy rather than instrument names.
  const TICK_LABELS: Record<string, [string, string]> = {
    'Emas/gr': ['Emas/gr', 'Gold/g'],
    'Perak/gr': ['Perak/gr', 'Silver/g']
  };
  function tickLabel(label: string): string {
    const p = TICK_LABELS[label];
    return p ? t(p[0], p[1]) : label;
  }

  function rowsOf(data: unknown): Record<string, unknown>[] {
    if (Array.isArray(data)) return data.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
    if (data && typeof data === 'object') {
      const o = data as Record<string, unknown>;
      for (const k of ['items', 'tickers', 'quotes', 'data', 'results', 'prices', 'markets']) {
        if (Array.isArray(o[k])) {
          return (o[k] as unknown[]).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object');
        }
      }
      const keys = Object.keys(o);
      const vals = keys.map((k) => o[k]).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x));
      if (vals.length) return vals.map((v, i) => ({ symbol: keys[i], ...v }));
    }
    return [];
  }

  function num(v: unknown): number | null {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
    return null;
  }

  function priceText(v: number): string {
    try {
      return new Intl.NumberFormat('id-ID', { maximumFractionDigits: v >= 1000 ? 0 : v >= 1 ? 2 : 4 }).format(v);
    } catch {
      return String(v);
    }
  }

  function normalize(data: unknown): Tick[] {
    const out: Tick[] = [];
    // v3 market ticker shape: { fx, crypto, gold_idr_per_gram, silver_idr_per_gram, fear_greed }
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const o = data as Record<string, any>;
      if (Array.isArray(o.fx)) {
        for (const f of o.fx) {
          const rate = num(f?.rate);
          if (rate !== null) out.push({ key: 'fx-' + String(f.code), label: String(f.code) + '/IDR', value: 'Rp ' + priceText(rate), change: null });
        }
      }
      if (Array.isArray(o.crypto)) {
        for (const cr of o.crypto) {
          const price = num(cr?.price_idr);
          if (price !== null) out.push({ key: 'cr-' + String(cr.id || cr.symbol), label: String(cr.symbol || cr.name || cr.id), value: 'Rp ' + priceText(price), change: num(cr?.change_24h) });
        }
      }
      const gold = num(o.gold_idr_per_gram), silver = num(o.silver_idr_per_gram);
      if (gold !== null) out.push({ key: 'xau', label: 'Emas/gr', value: 'Rp ' + priceText(gold), change: null });
      if (silver !== null) out.push({ key: 'xag', label: 'Perak/gr', value: 'Rp ' + priceText(silver), change: null });
      if (o.fear_greed && typeof o.fear_greed === 'object') {
        const val = num(o.fear_greed.value);
        if (val !== null) out.push({ key: 'fng', label: 'Fear & Greed', value: String(val) + (o.fear_greed.label ? ' · ' + String(o.fear_greed.label) : ''), change: null });
      }
      if (out.length) return out;
    }
    for (const row of rowsOf(data)) {
      const sym = String(row.symbol ?? row.code ?? row.ticker ?? row.id ?? row.pair ?? '').trim();
      const label = String(row.name ?? row.label ?? row.symbol ?? sym).trim();
      if (!label) continue;
      const price = num(row.price ?? row.last ?? row.last_price ?? row.close ?? row.value ?? row.rate ?? row.usd);
      if (price === null) continue;
      const change = num(
        row.change_pct ?? row.changePercent ?? row.change_percent ?? row.percent_change ?? row.pct_change ?? row.change_24h ?? row['24h_change'] ?? row.change ?? row.pct
      );
      const cur = typeof row.currency === 'string' ? row.currency : typeof row.quote === 'string' ? row.quote : '';
      out.push({
        key: sym || label,
        label: label || sym,
        value: (cur ? cur + ' ' : '') + priceText(price),
        change,
      });
      if (out.length >= 14) break;
    }
    return out;
  }

  onMount(() => {
    let alive = true;
    void (async () => {
      try {
        const data = await getMarketTicker();
        if (alive) ticks = normalize(data);
      } catch {
        if (alive) ticks = [];
      }
    })();
    return () => {
      alive = false;
    };
  });
</script>

{#if ticks.length}
  <div class="bd-ticker" role="region" aria-label={t('Ringkasan harga pasar', 'Market ticker')}>
    <span class="bd-ticker__label">{t('Pasar', 'Markets')}</span>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (scrollable region needs keyboard access; axe scrollable-region-focusable) -->
    <div class="bd-ticker__track" tabindex="0" role="group" aria-label={t('Daftar harga pasar', 'Market prices')}>
      {#each ticks as tk (tk.key)}
        <span class="bd-ticker__item">
          <span class="bd-ticker__sym">{tickLabel(tk.label)}</span>
          <span class="bd-ticker__val bd-num">{tk.value}</span>
          {#if tk.change !== null}
            <span
              class="bd-ticker__chg bd-num"
              class:bd-ticker__chg--up={tk.change > 0}
              class:bd-ticker__chg--down={tk.change < 0}
            >{tk.change > 0 ? '+' : ''}{tk.change.toFixed(2)}%</span>
          {/if}
        </span>
      {/each}
    </div>
  </div>
{/if}
