<script lang="ts">
  import Choice from '$lib/ui/Choice.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Input from '$lib/ui/Input.svelte';
  import { repo } from '$lib/db/repo';
  import { ledger } from '$lib/stores/ledger.svelte';
  import type { StepApi } from '../shared';
  import { t } from '$lib/i18n/lang.svelte';

  let { data = $bindable() }: { data?: { name: string } } = $props();
  if (!data) data = { name: ledger.ledger?.name ?? t('Rumah Tangga', 'Household') };
  let mode = $state('household');
  let error = $state('');

  export function validate(): string | null {
    const n = (data?.name ?? '').trim();
    if (!n) return (error = t('Isi nama ruang.', 'Ledger name is required.'));
    if (n.length > 60) return (error = t('Nama maksimal 60 karakter.', 'Name is at most 60 characters.'));
    error = '';
    return null;
  }
  export async function commit() {
    const l = ledger.ledger;
    if (l && l.name !== data!.name.trim()) await repo.save('ledgers', { id: l.id, name: data!.name.trim() });
  }
  void (null as unknown as StepApi);
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <p class="bd-muted">{t('Pilih jenis ruang. Saat ini hanya ruang rumah tangga yang tersedia.', 'Choose how Bendahara is used. Household is the only mode available right now.')}</p>
  <div class="bd-card bd-card--pad bd-page" style="gap:var(--space-2)" role="radiogroup" aria-label={t('Jenis ruang', 'Mode')}>
    <Choice type="radio" name="mode" value="household" bind:group={mode} label={t('Rumah tangga', 'Household')} help={t('Dua anggota memakai satu ruang bersama.', 'Two members share one ledger.')} />
    <div class="bd-row" style="justify-content:space-between">
      <Choice type="radio" name="mode" value="single" label={t('Pribadi', 'Personal')} disabled />
      <Badge>{t('Segera', 'Soon')}</Badge>
    </div>
    <div class="bd-row" style="justify-content:space-between">
      <Choice type="radio" name="mode" value="organisation" label={t('Organisasi', 'Organisation')} disabled />
      <Badge>{t('Segera', 'Soon')}</Badge>
    </div>
  </div>
  <Input label={t('Nama ruang', 'Ledger name')} bind:value={data.name} {error} maxlength={60} required />
</div>
