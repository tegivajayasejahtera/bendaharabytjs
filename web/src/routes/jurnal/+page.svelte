<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import { onMount } from 'svelte';
  import { pageTitle } from '$lib/i18n/strings';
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
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import {
    getJournal, createJournal, updateJournal, deleteJournal,
    type JournalItem, type JournalInput
  } from '$lib/features/v3-modes/api';
  import { errorText, initialsOf, formatDateTimeShort } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  const PROMPTS = $derived([
    { key: 'syukur', text: t('Hal kecil apa yang membuatmu bersyukur minggu ini?', 'What small thing made you grateful this week?') },
    { key: 'manfaat', text: t('Pengeluaran apa yang paling terasa manfaatnya minggu ini?', 'Which expense felt most worthwhile this week?') },
    { key: 'target', text: t('Apa yang ingin kita capai bulan depan?', 'What do we want to achieve next month?') },
    { key: 'hemat', text: t('Pengeluaran apa yang bisa kita kurangi bulan depan?', 'Which expense can we cut next month?') },
    { key: 'kenangan', text: t('Kenangan bersama apa yang ingin kamu ulangi?', 'Which shared memory do you want to relive?') },
    { key: 'tumbuh', text: t('Hal apa yang ingin kita pelajari bersama tahun ini?', 'What do we want to learn together this year?') }
  ]);

  let items = $state<JournalItem[]>([]);
  let loading = $state(true);
  let loadError = $state('');
  let filter = $state<'all' | 'shared' | 'private'>('all');
  let promptIndex = $state(0);

  const featured = $derived(PROMPTS[promptIndex % PROMPTS.length]);
  const filtered = $derived(items.filter((i) => filter === 'all' || i.visibility === filter));
  const sharedCount = $derived(items.filter((i) => i.visibility === 'shared').length);
  const privateCount = $derived(items.filter((i) => i.visibility === 'private').length);

  async function load() {
    loading = true;
    loadError = '';
    try {
      items = await getJournal();
    } catch (e) {
      loadError = errorText(e, t('Jurnal tidak dapat dimuat.', 'Journal could not be loaded.'));
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();
  });

  function promptText(key?: string | null): string {
    if (!key) return '';
    return PROMPTS.find((p) => p.key === key)?.text ?? '';
  }

  function authorName(it: JournalItem): string {
    return it.author_name || ledger.member(it.author_member_id)?.display_name || t('Anggota', 'Member');
  }

  function isMine(it: JournalItem): boolean {
    return it.author_member_id === session.memberId;
  }

  function nextPrompt() {
    promptIndex = (promptIndex + 1) % PROMPTS.length;
  }

  // ------------------------------------------------------------- form

  let sheetOpen = $state(false);
  let editing = $state<JournalItem | null>(null);
  let saving = $state(false);
  let formError = $state('');
  let title = $state('');
  let body = $state('');
  let visibility = $state('shared');
  let promptKey = $state<string | null>(null);
  let errors = $state<{ title?: string; body?: string }>({});

  const visibilityOptions = $derived([
    { value: 'shared', label: t('Bersama — pasangan bisa melihat', 'Shared — visible to partner') },
    { value: 'private', label: t('Hanya saya — pribadi', 'Only me — private') }
  ]);

  function openCreate(prefill?: { promptKey?: string; title?: string }) {
    editing = null;
    title = prefill?.title ?? '';
    body = '';
    visibility = 'shared';
    promptKey = prefill?.promptKey ?? null;
    errors = {};
    formError = '';
    sheetOpen = true;
  }

  function writeFromPrompt() {
    openCreate({ promptKey: featured.key, title: featured.text });
  }

  function openEdit(it: JournalItem) {
    editing = it;
    title = it.title;
    body = it.body ?? '';
    visibility = it.visibility === 'private' ? 'private' : 'shared';
    promptKey = it.prompt_key ?? null;
    errors = {};
    formError = '';
    sheetOpen = true;
  }

  function validate(): JournalInput | null {
    const errs: typeof errors = {};
    const titleClean = title.trim();
    if (!titleClean) errs.title = t('Judul wajib diisi.', 'Title is required.');
    else if (titleClean.length > 120) errs.title = t('Judul maksimal 120 karakter.', 'Title is at most 120 characters.');
    if (body.length > 5000) errs.body = t('Isi maksimal 5000 karakter.', 'Body is at most 5000 characters.');
    errors = errs;
    if (Object.keys(errs).length) return null;
    return { title: titleClean, body, visibility: visibility === 'private' ? 'private' : 'shared', prompt_key: promptKey };
  }

  async function save() {
    if (saving) return;
    const input = validate();
    if (!input) return;
    saving = true;
    formError = '';
    try {
      if (editing) {
        const updated = await updateJournal(editing.id, input);
        items = items.map((i) => (i.id === editing!.id ? { ...i, ...updated } : i));
        toast(t('Catatan jurnal diperbarui.', 'Journal entry updated.'), { tone: 'success' });
      } else {
        const created = await createJournal(input);
        items = [created, ...items];
        toast(t('Catatan jurnal disimpan.', 'Journal entry saved.'), { tone: 'success' });
      }
      sheetOpen = false;
    } catch (e) {
      formError = errorText(e, t('Catatan jurnal tidak dapat disimpan.', 'Journal entry could not be saved.'));
    } finally {
      saving = false;
    }
  }

  // ----------------------------------------------------------- delete

  let confirmOpen = $state(false);
  let deleting = $state<JournalItem | null>(null);

  function askDelete(it: JournalItem) {
    deleting = it;
    confirmOpen = true;
  }

  async function doDelete() {
    const target = deleting;
    if (!target) return;
    try {
      await deleteJournal(target.id);
      items = items.filter((i) => i.id !== target.id);
      toast(t('Catatan jurnal dihapus.', 'Journal entry deleted.'), { tone: 'success' });
    } catch (e) {
      toast(errorText(e, t('Catatan jurnal tidak dapat dihapus.', 'Journal entry could not be deleted.')), { tone: 'error' });
    }
  }
</script>

<svelte:head><title>{pageTitle(t('Jurnal', 'Journal'))}</title></svelte:head>

<div class="bd-page v3-page">
  <section class="v3-prompt" aria-label={t('Kartu obrolan', 'Conversation card')}>
    <div class="v3-sechead">
      <span class="v3-note" style="text-transform:uppercase;letter-spacing:.08em;font-weight:600">{t('Kartu obrolan', 'Conversation card')}</span>
      <button type="button" class="bd-btn bd-btn--ghost bd-btn--sm" onclick={nextPrompt}>
        <Icon name="refresh" size="sm" /> {t('Ganti pertanyaan', 'Change question')}
      </button>
    </div>
    <p class="v3-prompt__q">“{featured.text}”</p>
    <div class="v3-actions">
      <Button variant="primary" icon="edit" onclick={writeFromPrompt}>{t('Tulis jawaban', 'Write an answer')}</Button>
      <Button variant="secondary" icon="plus" onclick={() => openCreate()}>{t('Tulis bebas', 'Write freely')}</Button>
    </div>
  </section>

  <div class="v3-spread">
    <div class="v3-seg" role="group" aria-label={t('Saring catatan jurnal', 'Filter journal entries')}>
      <button type="button" class="v3-seg__btn" aria-pressed={filter === 'all'} onclick={() => (filter = 'all')}>{t('Semua', 'All')} ({items.length})</button>
      <button type="button" class="v3-seg__btn" aria-pressed={filter === 'shared'} onclick={() => (filter = 'shared')}>{t('Bersama', 'Shared')} ({sharedCount})</button>
      <button type="button" class="v3-seg__btn" aria-pressed={filter === 'private'} onclick={() => (filter = 'private')}>{t('Hanya saya', 'Only me')} ({privateCount})</button>
    </div>
    <Button variant="primary" icon="plus" onclick={() => openCreate()}>{t('Catatan baru', 'New entry')}</Button>
  </div>

  <ModeState loading={loading} error={loadError} onretry={load} label={t('Memuat jurnal…', 'Loading journal…')} />

  {#if !loading && !loadError}
    {#if items.length === 0}
      <EmptyState
        icon="book"
        title={t('Jurnal masih kosong', 'Journal is still empty')}
        body={t('Mulai isi jurnal keluarga dengan catatan bersama atau dengan menjawab pertanyaan di kartu obrolan.', 'Write a shared entry or answer the conversation card above to start filling the family journal.')}
        actionLabel={t('Tulis catatan pertama', 'Write the first entry')}
        onaction={() => openCreate()}
      />
    {:else if filtered.length === 0}
      <div class="v3-quiet">{t('Tidak ada catatan yang cocok dengan pilihan ini.', 'No entries for this filter yet.')}</div>
    {:else}
      <div class="v3-grid">
        {#each filtered as it (it.id)}
          <article class="v3-card">
            <div class="v3-sechead">
              <div class="v3-row" style="flex-wrap:nowrap;min-width:0">
                <span class="v3-avatar" aria-hidden="true">{initialsOf(authorName(it))}</span>
                <div style="min-width:0">
                  <span class="v3-li__title">{authorName(it)}{#if isMine(it)} <span class="v3-note">{t('(kamu)', '(you)')}</span>{/if}</span>
                  <span class="v3-note">{formatDateTimeShort(it.created_at)}</span>
                </div>
              </div>
              <Badge tone={it.visibility === 'private' ? 'warning' : 'accent'}>
                <Icon name={it.visibility === 'private' ? 'lock' : 'users'} size="sm" />
                {it.visibility === 'private' ? t('Hanya saya', 'Only me') : t('Bersama', 'Shared')}
              </Badge>
            </div>
            {#if promptText(it.prompt_key)}
              <span class="v3-note"><Icon name="chat" size="sm" /> {t('Kartu obrolan', 'Conversation card')} · {promptText(it.prompt_key)}</span>
            {/if}
            <h3 class="v3-sectitle">{it.title}</h3>
            {#if it.body}
              <p class="v3-hint" style="white-space:pre-line">{it.body}</p>
            {/if}
            {#if isMine(it)}
              <div class="v3-actions">
                <Button variant="ghost" size="sm" icon="edit" onclick={() => openEdit(it)}>{t('Ubah', 'Edit')}</Button>
                <Button variant="ghost" size="sm" icon="trash" onclick={() => askDelete(it)}>{t('Hapus', 'Delete')}</Button>
              </div>
            {/if}
          </article>
        {/each}
      </div>
    {/if}
    <p class="v3-note">{t('Hanya kamu yang bisa melihat catatan “Hanya saya”. Pasangan bisa membaca catatan “Bersama”.', '“Only me” entries are visible only to you. “Shared” entries can be read by your partner.')}</p>
  {/if}
</div>

<Sheet bind:open={sheetOpen} title={editing ? t('Ubah catatan jurnal', 'Edit journal entry') : promptKey ? t('Jawab kartu obrolan', 'Answer the conversation card') : t('Catatan jurnal baru', 'New journal entry')} onclose={() => { formError = ''; errors = {}; }}>
  <form class="v3-sheet-form" onsubmit={(e) => { e.preventDefault(); void save(); }}>
    {#if formError}
      <div class="bd-alert bd-alert--error" role="alert">
        <Icon name="error" class="bd-alert__icon" />
        <div class="bd-alert__body"><span>{formError}</span></div>
      </div>
    {/if}
    {#if promptKey}
      <div class="v3-card v3-card--soft" style="gap:var(--space-1)">
        <span class="v3-note">{t('Kartu obrolan', 'Conversation card')}</span>
        <span class="v3-li__title">{promptText(promptKey) || title}</span>
      </div>
    {/if}
    <Input label={t('Judul', 'Title')} bind:value={title} maxlength={120} required error={errors.title} placeholder={t('Judul catatan', 'Entry title')} autofocus />
    <Textarea label={t('Isi catatan', 'Entry body')} bind:value={body} rows={7} maxlength={5000} error={errors.body} placeholder={t('Tulis cerita, rencana, atau jawaban…', 'Write your story, plan, or answer here…')} />
    <Select label={t('Siapa yang bisa melihat', 'Visibility')} bind:value={visibility} options={visibilityOptions} />
    <p class="v3-note">{t('Catatan pribadi tidak muncul di perangkat pasangan. Kamu dan pasangan bisa membaca catatan bersama.', 'Private entries will not appear on your partner\'s device, while shared entries can be read by both of you.')}</p>  </form>

    {#snippet footer()}
      <Button variant="ghost" onclick={() => (sheetOpen = false)} disabled={saving}>{t('Batal', 'Cancel')}</Button>
      <span class="bd-spacer" style="flex:1"></span>
      <Button variant="primary" loading={saving} disabled={saving} onclick={save}>{editing ? t('Simpan perubahan', 'Save changes') : t('Simpan catatan', 'Save entry')}</Button>
    {/snippet}
</Sheet>

<ConfirmDialog
  bind:open={confirmOpen}
  title={t('Hapus catatan jurnal?', 'Delete journal entry?')}
  message={deleting ? t('Catatan "' + deleting.title + '" akan dihapus. Catatan ini tidak bisa dipulihkan.', 'The entry "' + deleting.title + '" will be deleted and cannot be recovered.') : ''}
  confirmLabel={t('Hapus catatan', 'Delete')}
  danger
  onconfirm={doDelete}
  oncancel={() => (deleting = null)}
/>
