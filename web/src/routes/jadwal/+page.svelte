<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import { onMount } from 'svelte';
  import { pageTitle } from '$lib/i18n/strings';
  import { monthShort as shortMonthName, formatDate } from '$lib/i18n/format';
  import { session } from '$lib/stores/session.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Sheet from '$lib/ui/Sheet.svelte';
  import Input from '$lib/ui/Input.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Textarea from '$lib/ui/Textarea.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import {
    getSchedule, createSchedule, updateSchedule, deleteSchedule, getSpace,
    type ScheduleItem, type ScheduleInput, type SpaceMember
  } from '$lib/features/v3-modes/api';
  import { baseCur, money, moneyField, parseMoneyField, errorText } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  let items = $state<ScheduleItem[]>([]);
  let members = $state<SpaceMember[]>([]);
  let loading = $state(true);
  let loadError = $state('');

  const cur = $derived(baseCur());
  const today = $derived(session.today);

  function sortAsc(a: ScheduleItem, b: ScheduleItem): number {
    return a.date.localeCompare(b.date) || (a.start_time ?? '').localeCompare(b.start_time ?? '') || a.title.localeCompare(b.title);
  }
  const upcoming = $derived(items.filter((i) => i.date >= today).sort(sortAsc));
  const past = $derived(items.filter((i) => i.date < today).sort((a, b) => -sortAsc(a, b)));
  const upcomingEstimate = $derived(upcoming.reduce((n, i) => n + Number(i.estimated_amount || 0), 0));

  async function load() {
    loading = true;
    loadError = '';
    try {
      const [sched, space] = await Promise.allSettled([getSchedule(), getSpace(session.ledgerId)]);
      if (sched.status === 'rejected') throw sched.reason;
      items = sched.value;
      if (space.status === 'fulfilled') members = space.value.members ?? [];
    } catch (e) {
      loadError = errorText(e, t('Jadwal tidak dapat dimuat.', 'Schedule could not be loaded.'));
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();
  });

  function pjName(it: ScheduleItem): string {
    if (!it.member_id) return '';
    return it.member_name || members.find((m) => m.id === it.member_id)?.display_name || ledger.member(it.member_id)?.display_name || t('Anggota', 'Member');
  }

  function monthShort(date: string): string {
    const m = Number(date.slice(5, 7));
    return shortMonthName(m);
  }

  function fullDate(date: string): string {
    return formatDate(date, { weekday: true, short: date.slice(0, 4) === today.slice(0, 4) });
  }

  function timeRange(it: ScheduleItem): string {
    if (it.start_time && it.end_time) return it.start_time + '–' + it.end_time;
    if (it.start_time) return t('Mulai ' + it.start_time, 'Starts ' + it.start_time);
    if (it.end_time) return t('Sampai ' + it.end_time, 'Until ' + it.end_time);
    return t('Sepanjang hari', 'All day');
  }

  // ------------------------------------------------------------- form

  let sheetOpen = $state(false);
  let editing = $state<ScheduleItem | null>(null);
  let saving = $state(false);
  let formError = $state('');
  let title = $state('');
  let date = $state('');
  let startTime = $state('');
  let endTime = $state('');
  let memberId = $state('');
  let amountText = $state('');
  let note = $state('');
  let errors = $state<{ title?: string; date?: string; time?: string; amount?: string }>({});

  const memberOptions = $derived([
    { value: '', label: members.length ? t('— Tanpa penanggung jawab —', '— No PIC —') : t('— Belum ada anggota —', '— No members yet —') },
    ...members.map((m) => ({ value: m.id, label: m.display_name + (m.is_self ? t(' (kamu)', ' (you)') : '') }))
  ]);

  function openCreate() {
    editing = null;
    title = '';
    date = session.today;
    startTime = '';
    endTime = '';
    memberId = session.memberId || '';
    amountText = '';
    note = '';
    errors = {};
    formError = '';
    sheetOpen = true;
  }

  function openEdit(it: ScheduleItem) {
    editing = it;
    title = it.title;
    date = it.date;
    startTime = it.start_time ?? '';
    endTime = it.end_time ?? '';
    memberId = it.member_id ?? '';
    amountText = it.estimated_amount ? moneyField(it.estimated_amount, cur) : '';
    note = it.note ?? '';
    errors = {};
    formError = '';
    sheetOpen = true;
  }

  function validate(): ScheduleInput | null {
    const errs: typeof errors = {};
    const titleClean = title.trim();
    if (!titleClean) errs.title = t('Judul wajib diisi.', 'Title is required.');
    else if (titleClean.length > 120) errs.title = t('Judul maksimal 120 karakter.', 'Title is at most 120 characters.');
    if (!date) errs.date = t('Tanggal wajib diisi.', 'Date is required.');
    if (startTime && endTime && endTime < startTime) errs.time = t('Jam selesai harus sama dengan atau setelah jam mulai.', 'End time cannot be earlier than start time.');
    let amount = 0;
    if (amountText.trim()) {
      const parsed = parseMoneyField(amountText, cur);
      if (parsed === null || !Number.isInteger(parsed) || parsed < 0) errs.amount = t('Masukkan jumlah bulat 0 atau lebih.', 'Invalid amount.');
      else amount = parsed;
    }
    errors = errs;
    if (Object.keys(errs).length) return null;
    return {
      title: titleClean,
      date,
      start_time: startTime || null,
      end_time: endTime || null,
      member_id: memberId || null,
      estimated_amount: amount,
      note: note.trim()
    };
  }

  async function save() {
    if (saving) return;
    const input = validate();
    if (!input) return;
    saving = true;
    formError = '';
    try {
      if (editing) {
        const updated = await updateSchedule(editing.id, input);
        items = items.map((i) => (i.id === editing!.id ? { ...i, ...updated } : i));
        toast(t('Jadwal diperbarui.', 'Schedule updated.'), { tone: 'success' });
      } else {
        const created = await createSchedule(input);
        items = [...items, created];
        toast(t('Jadwal ditambahkan.', 'Schedule added.'), { tone: 'success' });
      }
      sheetOpen = false;
    } catch (e) {
      formError = errorText(e, t('Jadwal tidak dapat disimpan.', 'Schedule could not be saved.'));
    } finally {
      saving = false;
    }
  }

  // ----------------------------------------------------------- delete

  let confirmOpen = $state(false);
  let deleting = $state<ScheduleItem | null>(null);

  function askDelete(it: ScheduleItem) {
    deleting = it;
    confirmOpen = true;
  }

  async function doDelete() {
    const target = deleting;
    if (!target) return;
    try {
      await deleteSchedule(target.id);
      items = items.filter((i) => i.id !== target.id);
      toast(t('Jadwal dihapus.', 'Schedule deleted.'), { tone: 'success' });
    } catch (e) {
      toast(errorText(e, t('Jadwal tidak dapat dihapus.', 'Schedule could not be deleted.')), { tone: 'error' });
    }
  }
</script>

<svelte:head><title>{pageTitle(t('Jadwal', 'Schedule'))}</title></svelte:head>

<div class="bd-page v3-page">
  <div class="v3-spread">
    <p class="v3-hint">{t('Catat agenda bersama, penanggung jawab, dan perkiraan biaya.', 'Record shared plans, who handles them, and estimated costs.')}</p>
    <Button variant="primary" icon="plus" onclick={openCreate}>{t('Tambah jadwal', 'Add schedule')}</Button>
  </div>

  <ModeState loading={loading} error={loadError} onretry={load} label={t('Memuat jadwal…', 'Loading schedule…')} />

  {#if !loading && !loadError}
    {#if items.length === 0}
      <EmptyState
        icon="calendar"
        title={t('Belum ada jadwal', 'No schedule yet')}
        body={t('Catat agenda bersama agar tugas dan biaya lebih jelas.', 'Start recording shared plans so tasks and costs are clearer.')}
        actionLabel={t('Tambah jadwal', 'Add schedule')}
        onaction={openCreate}
      />
    {:else}
      {#if upcoming.length}
        <section class="v3-card" aria-label={t('Jadwal akan datang', 'Upcoming schedule')}>
          <div class="v3-sechead">
            <h2 class="v3-sectitle">{t('Akan datang', 'Upcoming')}</h2>
            <div class="v3-row">
              <Badge tone="accent">{t(upcoming.length + ' agenda', upcoming.length + ' items')}</Badge>
              {#if upcomingEstimate > 0}<Badge tone="neutral">{t('Perkiraan', 'Estimated')} {money(upcomingEstimate, cur)}</Badge>{/if}
            </div>
          </div>
          <ul class="v3-list">
            {#each upcoming as it (it.id)}
              <li>
                <div class="v3-datecard" aria-hidden="true">
                  <span class="v3-datecard__day">{it.date.slice(8, 10)}</span>
                  <span class="v3-datecard__mon">{monthShort(it.date)}</span>
                </div>
                <div class="v3-li__body">
                  <span class="v3-li__title">{it.title}</span>
                  <span class="v3-li__sub">{fullDate(it.date)} · {timeRange(it)}</span>
                  <div class="v3-row">
                    {#if pjName(it)}
                      <Badge tone="neutral"><Icon name="user" size="sm" /> {pjName(it)}</Badge>
                    {/if}
                    {#if it.estimated_amount > 0}
                      <Badge tone="accent">{t('Perkiraan', 'Estimated')} {money(it.estimated_amount, cur)}</Badge>
                    {/if}
                  </div>
                  {#if it.note}<span class="v3-li__note">{it.note}</span>{/if}
                </div>
                <div class="v3-li__side">
                  <Button variant="ghost" size="sm" icon="edit" class="v3-icon-btn" aria-label={t('Ubah jadwal ' + it.title, 'Edit ' + it.title)} onclick={() => openEdit(it)} />
                  <Button variant="ghost" size="sm" icon="trash" class="v3-icon-btn" aria-label={t('Hapus jadwal ' + it.title, 'Delete ' + it.title)} onclick={() => askDelete(it)} />
                </div>
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      {#if past.length}
        <section class="v3-card" aria-label={t('Jadwal sudah lewat', 'Past schedule')}>
          <div class="v3-sechead">
            <h2 class="v3-sectitle">{t('Sudah lewat', 'Past')}</h2>
            <Badge tone="neutral">{t(past.length + ' agenda', past.length + ' items')}</Badge>
          </div>
          <ul class="v3-list">
            {#each past as it (it.id)}
              <li>
                <div class="v3-datecard" aria-hidden="true">
                  <span class="v3-datecard__day">{it.date.slice(8, 10)}</span>
                  <span class="v3-datecard__mon">{monthShort(it.date)}</span>
                </div>
                <div class="v3-li__body">
                  <span class="v3-li__title">{it.title}</span>
                  <span class="v3-li__sub">{fullDate(it.date)} · {timeRange(it)}</span>
                  <div class="v3-row">
                    {#if pjName(it)}
                      <Badge tone="neutral"><Icon name="user" size="sm" /> {pjName(it)}</Badge>
                    {/if}
                    {#if it.estimated_amount > 0}
                      <Badge tone="neutral">{t('Perkiraan', 'Estimated')} {money(it.estimated_amount, cur)}</Badge>
                    {/if}
                  </div>
                  {#if it.note}<span class="v3-li__note">{it.note}</span>{/if}
                </div>
                <div class="v3-li__side">
                  <Button variant="ghost" size="sm" icon="edit" class="v3-icon-btn" aria-label={t('Ubah jadwal ' + it.title, 'Edit ' + it.title)} onclick={() => openEdit(it)} />
                  <Button variant="ghost" size="sm" icon="trash" class="v3-icon-btn" aria-label={t('Hapus jadwal ' + it.title, 'Delete ' + it.title)} onclick={() => askDelete(it)} />
                </div>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    {/if}
  {/if}
</div>

<Sheet bind:open={sheetOpen} title={editing ? t('Ubah jadwal', 'Edit schedule') : t('Tambah jadwal', 'Add schedule')} onclose={() => { formError = ''; errors = {}; }}>
  <form class="v3-sheet-form" onsubmit={(e) => { e.preventDefault(); void save(); }}>
    {#if formError}
      <div class="bd-alert bd-alert--error" role="alert">
        <Icon name="error" class="bd-alert__icon" />
        <div class="bd-alert__body"><span>{formError}</span></div>
      </div>
    {/if}
    <Input label={t('Judul', 'Title')} bind:value={title} placeholder={t('Contoh: Servis AC villa', 'Example: Villa AC service')} maxlength={120} required error={errors.title} autofocus />
    <div class="v3-fields--row">
      <Input label={t('Tanggal', 'Date')} type="date" bind:value={date} required error={errors.date} />
      <Input label={t('Jam mulai', 'Start time')} type="time" bind:value={startTime} error={errors.time} />
      <Input label={t('Jam selesai', 'End time')} type="time" bind:value={endTime} error={errors.time} />
    </div>
    <Select label={t('Penanggung jawab', 'Person in charge')} bind:value={memberId} options={memberOptions} />
    <MoneyInput label={t('Perkiraan biaya (opsional)', 'Estimated cost (optional)')} bind:value={amountText} currency={cur} error={errors.amount} placeholder="0" />
    <Textarea label={t('Catatan', 'Note')} bind:value={note} rows={2} maxlength={500} placeholder={t('Detail singkat, lokasi, atau hal yang perlu disiapkan', 'Short details, location, or things to prepare')} />  </form>

    {#snippet footer()}
      <Button variant="ghost" onclick={() => (sheetOpen = false)} disabled={saving}>{t('Batal', 'Cancel')}</Button>
      <span class="bd-spacer" style="flex:1"></span>
      <Button variant="primary" loading={saving} disabled={saving} onclick={save}>{editing ? t('Simpan perubahan', 'Save changes') : t('Tambah jadwal', 'Add schedule')}</Button>
    {/snippet}
</Sheet>

<ConfirmDialog
  bind:open={confirmOpen}
  title={t('Hapus jadwal?', 'Delete schedule?')}
  message={deleting ? t('Agenda "' + deleting.title + '" akan dihapus dari jadwal bersama.', 'The schedule "' + deleting.title + '" will be deleted from the shared schedule.') : ''}
  confirmLabel={t('Hapus jadwal', 'Delete')}
  danger
  onconfirm={doDelete}
  oncancel={() => (deleting = null)}
/>
