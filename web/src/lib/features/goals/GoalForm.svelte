<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Select from '$lib/ui/Select.svelte';
  import ColourPicker from '$lib/ui/ColourPicker.svelte';
  import IconPicker from '$lib/ui/IconPicker.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import AmountField from '$lib/features/budgets/AmountField.svelte';
  import DraftBanner from '$lib/features/drafts/DraftBanner.svelte';
  import { clearDraft } from '$lib/features/drafts/drafts';
  import { draftKey, persistDraft, resumeDraft, type FormSnapshot } from '$lib/features/drafts/snapshot';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { saveGoal, removeGoal } from '$lib/actions/goal';
  import { GOAL_ICONS } from '$lib/ui/icons/registry';
  import { haptic } from '$lib/motion/haptics';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { t } from '$lib/i18n/lang.svelte';

  let { goalId = null, open = $bindable(false) }: { goalId?: string | null; open?: boolean } = $props();

  let name = $state('');
  let target = $state(0);
  let date = $state('');
  let account = $state('');
  let initial = $state(0);
  let icon = $state('target');
  let colour = $state('cat-2');
  let submitted = $state(false);
  let busy = $state(false);
  let confirmDel = $state(false);
  let wasOpen = false;

  // Draft (feedback 11): an interrupted sheet reopens with the fields the member already filled.
  const draftName = $derived(draftKey('tujuan', goalId));
  let baseline: FormSnapshot = {};
  let hydrated = $state(false);
  let restored = $state(false);
  let loadToken = 0;

  const accounts = $derived(ledger.accounts.filter((a) => !a.archived && ['cash', 'bank', 'ewallet'].includes(a.kind)));

  function snapshot(): FormSnapshot {
    return { name, target, date, account, initial, icon, colour };
  }

  function reset() {
    submitted = false;
    const g = goalId ? ledger.get('goals', goalId) : undefined;
    name = g?.name ?? '';
    target = g?.target_amount ?? 0;
    date = g?.target_date ?? '';
    account = g?.account_id ?? '';
    initial = g?.initial_amount ?? 0;
    icon = g?.icon ?? 'target';
    colour = g?.colour ?? 'cat-2';
    baseline = snapshot();
  }

  function applyDraft(d: FormSnapshot) {
    const s = { ...baseline, ...d };
    name = String(s.name ?? '');
    target = Number(s.target ?? 0);
    date = String(s.date ?? '');
    account = String(s.account ?? '');
    initial = Number(s.initial ?? 0);
    icon = String(s.icon ?? 'target');
    colour = String(s.colour ?? 'cat-2');
  }

  function startNew() {
    reset();
    restored = false;
    hydrated = true;
    clearDraft(draftName);
  }

  $effect(() => {
    if (open) {
      if (wasOpen) return;
      wasOpen = true;
      hydrated = false;
      restored = false;
      reset();
      const token = ++loadToken;
      void resumeDraft<FormSnapshot>(draftName, baseline).then((d) => {
        if (token !== loadToken || !open) return;
        if (d) {
          applyDraft(d);
          restored = true;
        }
        hydrated = true;
      });
      return;
    }
    if (!wasOpen) return;
    wasOpen = false;
    hydrated = false;
    restored = false;
    clearDraft(draftName);
  });

  $effect(() => {
    if (!hydrated || !open) return;
    persistDraft(draftName, snapshot(), baseline);
  });

  const errors = $derived({
    name: submitted && !name.trim() ? t('Isi nama target.', 'Name is required.') : '',
    target: submitted && target <= 0 ? t('Target harus lebih dari 0.', 'Target must be greater than 0.') : '',
    date: submitted && date && !goalId && date < session.today ? t('Pilih hari ini atau tanggal setelahnya.', 'Target date cannot be in the past.') : ''
  });

  async function save() {
    submitted = true;
    if (!name.trim() || target <= 0 || (date && !goalId && date < session.today)) {
      haptic('error');
      return;
    }
    busy = true;
    try {
      const g = await saveGoal({ id: goalId ?? undefined, name: name.trim().slice(0, 60), target_amount: target, target_date: date || null, account_id: account || null, initial_amount: account ? 0 : initial, icon, colour });
      haptic('success');
      toast(goalId ? t('Target diperbarui', 'Goal updated') : t('Target ditambahkan', 'Goal added'), { tone: 'success' });
      clearDraft(draftName);
      open = false;
      if (!goalId) void goto(base + '/tujuan/' + g.id);
    } finally {
      busy = false;
    }
  }
  async function del() {
    if (!goalId) return;
    await removeGoal(goalId);
    open = false;
    void goto(base + '/tujuan');
  }
</script>

<Sheet bind:open title={goalId ? t('Ubah target', 'Edit goal') : t('Tambah target', 'Add goal')}>
  <div class="gf">
    {#if restored}<DraftBanner onrestart={startNew} />{/if}
    <Input bind:value={name} label={t('Nama target', 'Goal name')} placeholder={t('Liburan Jepang', 'Trip to Japan')} maxlength={60} error={errors.name} />
    <AmountField bind:value={target} label={t('Target', 'Target')} error={errors.target} />
    <Input type="date" bind:value={date} label={t('Tanggal target (opsional)', 'Target date (optional)')} error={errors.date} />
    <Select bind:value={account} label={t('Dompet tabungan (opsional)', 'Savings account (optional)')} help={t('Jika memilih dompet, jumlah terkumpul mengikuti saldo dompet itu.', 'If chosen, progress follows that account\'s balance.')} options={[{ value: '', label: t('Tanpa dompet', 'No account') }, ...accounts.map((a) => ({ value: a.id, label: a.name }))]} />
    {#if !account}<AmountField bind:value={initial} label={t('Sudah terkumpul', 'Already saved')} />{/if}
    <div>
      <span class="bd-label">{t('Ikon', 'Icon')}</span>
      <IconPicker bind:value={icon} icons={GOAL_ICONS} {colour} />
    </div>
    <div>
      <span class="bd-label">{t('Warna', 'Colour')}</span>
      <ColourPicker bind:value={colour} />
    </div>
  </div>
  {#snippet footer()}
    {#if goalId}<Button variant="danger" onclick={() => (confirmDel = true)}>{t('Hapus', 'Delete')}</Button>{/if}
    <span class="bd-spacer"></span>
    <Button variant="primary" loading={busy} onclick={save}>{t('Simpan', 'Save')}</Button>
  {/snippet}
</Sheet>
<ConfirmDialog bind:open={confirmDel} title={t('Hapus target?', 'Delete goal?')} message={t('Target ' + name + ' akan dihapus. Catatan setoran tetap ada.', 'Goal ' + name + ' will be deleted. Contribution records stay.')} confirmLabel={t('Hapus target', 'Delete')} danger onconfirm={del} />

<style>
  .gf {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
</style>
