<script lang="ts">
  import Input from '$lib/ui/Input.svelte';
  import ColourPicker from '$lib/ui/ColourPicker.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Avatar from '$lib/ui/Avatar.svelte';
  import { repo, type RepoOp } from '$lib/db/repo';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { avatarOp, compressAvatar, memberAvatar } from '../shared';
  import { t } from '$lib/i18n/lang.svelte';

  /** This step edits only the signed-in member's own identity (2026-12-12). */
  interface Draft { id: string; name: string; colour: string; photo: string | null }

  let { data = $bindable() }: { data?: Draft } = $props();

  function selfId(): string {
    return ledger.member(session.memberId)?.id ?? session.memberId;
  }
  function fresh(): Draft {
    const id = selfId();
    const m = ledger.member(id);
    return { id, name: m?.display_name ?? '', colour: m?.colour ?? 'cat-3', photo: memberAvatar(id) };
  }
  // Older drafts held every member (or another member on a shared device): replace them with this member only.
  if (!data || data.id !== selfId()) data = fresh();
  /** Photo that was already stored when the step opened: only a change writes a settings row. */
  let savedPhoto = $state<string | null>(data?.photo ?? null);
  let error = $state('');
  let photoError = $state('');
  let busy = $state(false);
  let file: HTMLInputElement | undefined = $state();

  export function validate(): string | null {
    const n = data!.name.trim();
    if (!n || n.length > 30) return (error = t('Isi nama tampilan dengan 1–30 karakter.', 'Display name must be 1–30 characters.'));
    if (ledger.members.some((m) => m.id !== data!.id && m.colour === data!.colour)) return (error = t('Warna sudah dipakai anggota lain.', 'That colour is already used by another member.'));
    error = '';
    return null;
  }
  export async function commit() {
    const ops: RepoOp[] = [{ entity: 'members', id: data!.id, data: { display_name: data!.name.trim(), colour: data!.colour } }];
    if ((data!.photo ?? null) !== savedPhoto) ops.push(avatarOp(data!.id, data!.photo));
    await repo.batch(ops);
    savedPhoto = data!.photo;
  }

  async function onpick(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const f = el.files?.[0];
    el.value = '';
    if (!f) return;
    photoError = '';
    busy = true;
    try {
      data!.photo = await compressAvatar(f);
    } catch (err) {
      photoError = err instanceof Error ? err.message : t('Foto gagal diproses.', 'Photo could not be processed.');
    } finally {
      busy = false;
    }
  }
  function removePhoto() {
    data!.photo = null;
    photoError = '';
  }
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <p class="bd-muted">{t('Atur profil di ruang ini. Isi nama tampilan. Pilih warna dan foto profil.', 'Set your identity in this ledger: display name, colour, and profile photo.')}</p>
  <div class="bd-card bd-card--pad bd-page" style="gap:var(--space-3)" data-testid="member-row">
    <div class="bd-row" style="gap:var(--space-3);align-items:center">
      <Avatar name={data.name} colour={data.colour} src={data.photo ?? undefined} size="lg" />
      <div class="bd-page" style="gap:var(--space-1)">
        <Button size="sm" variant="secondary" icon="camera" loading={busy} onclick={() => file?.click()}>{t('Pilih foto', 'Choose photo')}</Button>
        {#if data.photo}<Button size="sm" variant="ghost" icon="trash" onclick={removePhoto}>{t('Hapus foto', 'Remove photo')}</Button>{/if}
      </div>
    </div>
    <input bind:this={file} type="file" accept="image/*" hidden onchange={onpick} data-testid="member-avatar-input" />
    {#if photoError}<span class="bd-error" role="alert">{photoError}</span>{/if}
    <Input label={t('Nama tampilan', 'Display name')} bind:value={data.name} maxlength={30} />
    <div class="bd-field">
      <span class="bd-label">{t('Warna', 'Colour')}</span>
      <ColourPicker bind:value={data.colour} ariaLabel={t('Warna ' + data.name, 'Colour ' + data.name)} />
    </div>
  </div>
  {#if error}<div class="bd-error" role="alert" data-testid="step-error">{error}</div>{/if}
</div>
