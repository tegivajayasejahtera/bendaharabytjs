<script lang="ts">
  import Input from '$lib/ui/Input.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Button from '$lib/ui/Button.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import IconPicker from '$lib/ui/IconPicker.svelte';
  import RowCard from '../RowCard.svelte';
  import { repo } from '$lib/db/repo';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { uuidv7 } from '$domain/uuid.js';
  import { parseMinorText } from '$lib/features/accounts/moneytext';
  import { GOAL_ICONS } from '$lib/ui/icons/registry';
  import { formatMoney } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  interface Row { key: string; name: string; target: string; date: string; account: string; initial: string; icon: string }
  let { data = $bindable() }: { data?: { rows: Row[] } } = $props();
  if (!data) data = { rows: [] };
  const existing = $derived(ledger.goals);
  const accountOptions = $derived([{ value: '', label: t('Tanpa dompet khusus', 'No dedicated account') }, ...ledger.accounts.filter((a) => ['cash', 'bank', 'ewallet'].includes(a.kind) && !a.archived).map((a) => ({ value: a.id, label: a.name }))]);
  const blank = (): Row => ({ key: uuidv7(), name: '', target: '', date: '', account: '', initial: '', icon: 'target' });
  let error = $state('');
  let rowErr = $state<Record<string, string>>({});

  export function validate(): string | null {
    rowErr = {};
    error = '';
    for (const r of data!.rows) {
      const target = parseMinorText(r.target, 'IDR');
      const ini = r.initial.trim() ? parseMinorText(r.initial, 'IDR') : 0;
      if (!r.name.trim()) rowErr[r.key] = t('Isi nama target.', 'Goal name is required.');
      else if (!target || target <= 0) rowErr[r.key] = t('Target harus lebih dari 0.', 'The target must be greater than 0.');
      else if (r.date && r.date < session.today) rowErr[r.key] = t('Pilih hari ini atau tanggal setelahnya.', 'The target date cannot be in the past.');
      else if (ini === null || ini < 0) rowErr[r.key] = t('Jumlah terkumpul harus 0 atau lebih.', 'The saved amount must be 0 or more.');
    }
    return Object.keys(rowErr).length ? t('Periksa target yang ditandai.', 'Check the highlighted goals.') : null;
  }
  export async function commit() {
    let sort = ledger.goals.reduce((m, g) => Math.max(m, g.sort), 0);
    await repo.batch(
      data!.rows.map((r) => ({
        entity: 'goals' as const,
        id: uuidv7(),
        data: {
          name: r.name.trim(), target_amount: parseMinorText(r.target, 'IDR'), target_date: r.date || null, account_id: r.account || null, initial_amount: r.initial.trim() ? parseMinorText(r.initial, 'IDR') : 0,
          icon: r.icon || 'target', colour: 'cat-2', sort: (sort += 10)
        }
      }))
    );
    data!.rows = [];
  }
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <p class="bd-muted">{t('Opsional. Isi nama dan nominal target. Pilih ikon. Bendahara menghitung berapa yang perlu ditabung tiap bulan.', 'Optional. Give it a name, icon, and target; Bendahara calculates how much to save each month.')}</p>
  {#if existing.length}
    <div class="bd-card">
      {#each existing as g (g.id)}
        <div class="bd-item" style="cursor:default"><span class="bd-item__body"><span class="bd-item__title">{g.name}</span></span><span class="bd-item__value bd-amount">{formatMoney(g.target_amount, 'IDR')}</span></div>
      {/each}
    </div>
  {/if}
  {#each data.rows as r, i (r.key)}
    <RowCard title={t('Target ' + (existing.length + i + 1), 'Goal ' + (existing.length + i + 1))} onremove={() => (data!.rows = data!.rows.filter((x) => x.key !== r.key))}>
      <Input label={t('Nama', 'Name')} bind:value={r.name} error={rowErr[r.key]} placeholder={t('Contoh: Liburan Jepang', 'Example: Japan trip')} />
      <div class="bd-field">
        <span class="bd-label">{t('Ikon', 'Icon')}</span>
        <IconPicker bind:value={r.icon} icons={GOAL_ICONS} colour="cat-2" ariaLabel={t('Ikon target ' + (r.name || existing.length + i + 1), 'Goal icon ' + (r.name || existing.length + i + 1))} />
      </div>
      <MoneyInput label={t('Target', 'Target')} bind:value={r.target} />
      <Input label={t('Tanggal target (opsional)', 'Target date (optional)')} type="date" bind:value={r.date} min={session.today} />
      <Select label={t('Dompet tabungan (opsional)', 'Savings account (optional)')} bind:value={r.account} options={accountOptions} help={t('Jika memilih dompet, jumlah terkumpul mengikuti saldo dompet itu.', 'If chosen, progress follows this account balance.')} />
      <MoneyInput label={t('Sudah terkumpul', 'Saved so far')} bind:value={r.initial} placeholder="0" />
    </RowCard>
  {/each}
  {#if error}<div class="bd-error" role="alert">{error}</div>{/if}
  <Button variant="secondary" icon="plus" onclick={() => data!.rows.push(blank())}>{t('Tambah target', 'Add goal')}</Button>
</div>
