<script lang="ts">
  import SplitBar from '$lib/charts/SplitBar.svelte';
  import { cycleByMember } from '$lib/stores/selectors';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { formatCompact } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  let { month }: { month: string } = $props();
  const rows = $derived(cycleByMember(month));
  const segs = $derived(rows.map((r) => ({ label: ledger.member(r.member_id)?.display_name ?? t('Anggota', 'Member'), value: r.amount, colour: 'var(--bd-' + (ledger.member(r.member_id)?.colour ?? 'cat-0') + ')' })));
  const aria = $derived(t('Pengeluaran per orang: ', 'Spending by person: ') + segs.map((s) => s.label + ' ' + formatCompact(s.value)).join(', ') + '.');
</script>

{#if segs.length}
  <section class="bd-card bd-card--pad" aria-label={t('Siapa yang mengeluarkan', 'Who spent what')}>
    <h2 class="bd-section-title" style="margin-bottom:var(--space-3)">{t('Siapa yang mengeluarkan', 'Who spent what')}</h2>
    <SplitBar segments={segs} format={formatCompact} ariaLabel={aria} />
  </section>
{/if}