<script lang="ts">
  import { base } from '$app/paths';
  import { toast } from '$lib/stores/ui.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Select from '$lib/ui/Select.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import { createInvite, revokeInvite, removeMember, type Space, type SpaceMember, type SpaceInvite } from '$lib/features/v3-modes/api';
  import {
    errorText, initialsOf, roleLabel, shortDate, dateOf, expiryLabel, isExpired, copyText
  } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  let {
    space, members, invites, owner, onmembers, oninvites
  }: {
    space: Space;
    members: SpaceMember[];
    invites: SpaceInvite[];
    owner: boolean;
    onmembers: (m: SpaceMember[]) => void;
    oninvites: (i: SpaceInvite[]) => void;
  } = $props();

  const canInvite = $derived(space.mode === 'couple' || (space.mode === 'business' && owner));
  const canRemove = $derived(space.mode === 'business' && owner);

  const activeInvites = $derived(
    invites
      .filter((v) => !v.used_at && !v.revoked_at)
      .slice()
      .sort((a, b) => Number(isExpired(a.expires_at)) - Number(isExpired(b.expires_at)) || (a.expires_at || '').localeCompare(b.expires_at || ''))
  );

  const roleOptions = $derived([
    { value: 'manager', label: t('Manager — mencatat transaksi serta mengelola dompet dan laporan', 'Manager — record transactions, manage wallets & reports') },
    { value: 'admin', label: t('Admin — hanya mencatat transaksi', 'Admin — record transactions only') }
  ]);

  let inviteRole = $state('manager');
  let creatingInvite = $state(false);
  let inviteError = $state('');
  let created = $state<SpaceInvite | null>(null);
  let busyInviteId = $state('');

  async function makeInvite() {
    if (creatingInvite) return;
    creatingInvite = true;
    inviteError = '';
    try {
      const res = await createInvite(space.id, space.mode === 'business' ? inviteRole : undefined);
      const inv: SpaceInvite = {
        id: res.id ?? 'new-' + Date.now(),
        code: res.code,
        role: res.role,
        expires_at: res.expires_at
      };
      oninvites([inv, ...invites]);
      created = inv;
      toast(t('Kode undangan dibuat.', 'Invite code created.'), { tone: 'success' });
    } catch (e) {
      inviteError = errorText(e, t('Gagal membuat kode undangan.', 'Invite code could not be created.'));
    } finally {
      creatingInvite = false;
    }
  }

  async function revoke(inv: SpaceInvite) {
    if (busyInviteId) return;
    busyInviteId = inv.id;
    try {
      await revokeInvite(space.id, inv.id);
      oninvites(invites.filter((v) => v.id !== inv.id));
      if (created?.id === inv.id) created = null;
      toast(t('Kode undangan dicabut.', 'Invite code revoked.'), { tone: 'success' });
    } catch (e) {
      toast(errorText(e, t('Gagal mencabut kode undangan.', 'Invite code could not be revoked.')), { tone: 'error' });
    } finally {
      busyInviteId = '';
    }
  }

  async function copyCode(code: string) {
    const ok = await copyText(code);
    toast(ok ? t('Kode undangan disalin.', 'Invite code copied.') : t('Gagal menyalin kode undangan. Salin kode secara manual.', 'Could not copy automatically. Please copy it manually.'), { tone: ok ? 'success' : 'warning' });
  }

  // ----------------------------------------------------------- members

  let confirmRemove = $state(false);
  let removing = $state<SpaceMember | null>(null);
  let busyRemoveId = $state('');

  function askRemove(m: SpaceMember) {
    removing = m;
    confirmRemove = true;
  }

  async function doRemove() {
    const target = removing;
    if (!target) return;
    busyRemoveId = target.id;
    try {
      await removeMember(space.id, target.id);
      onmembers(members.filter((m) => m.id !== target.id));
      toast(t(target.display_name + ' dikeluarkan dari ruang.', target.display_name + ' was removed from the space.'), { tone: 'success' });
    } catch (e) {
      toast(errorText(e, t('Gagal mengeluarkan anggota.', 'Member could not be removed.')), { tone: 'error' });
    } finally {
      busyRemoveId = '';
    }
  }
</script>

<section class="v3-card" aria-label={t('Anggota ruang', 'Space members')}>
  <div class="v3-sechead">
    <h2 class="v3-sectitle">{t('Anggota', 'Members')}</h2>
    <Badge tone="neutral">{t(members.length + ' orang', members.length + ' people')}</Badge>
  </div>
  {#if members.length === 0}
    <p class="v3-quiet">{t('Belum ada data anggota. Muat ulang halaman untuk mencoba lagi.', 'No member data yet. Reload the page to try again.')}</p>
  {:else}
    <ul class="v3-list">
      {#each members as m (m.id)}
        <li>
          <span class="v3-avatar" aria-hidden="true">{initialsOf(m.display_name)}</span>
          <div class="v3-li__body">
            <span class="v3-li__title">{m.display_name}</span>
            <span class="v3-li__sub">
              {#if m.email}{m.email} · {/if}{m.joined_at ? t('bergabung ' + shortDate(dateOf(m.joined_at)), 'joined ' + shortDate(dateOf(m.joined_at))) : t('anggota ruang', 'space member')}
            </span>
            <div class="v3-row" style="margin-top:var(--space-1)">
              {#if m.is_owner}
                <Badge tone="accent"><Icon name="shield" size="sm" /> {t('Owner', 'Owner')}</Badge>
              {:else}
                <Badge tone={m.role === 'manager' ? 'accent' : 'neutral'}>{roleLabel(m.role)}</Badge>
              {/if}
              {#if m.is_self}<Badge tone="neutral">{t('Kamu', 'You')}</Badge>{/if}
            </div>
          </div>
          {#if canRemove && !m.is_owner && !m.is_self}
            <Button
              variant="ghost"
              size="sm"
              icon="trash"
              class="v3-icon-btn"
              aria-label={t('Keluarkan ' + m.display_name + ' dari ruang', 'Remove ' + m.display_name)}
              loading={busyRemoveId === m.id}
              disabled={!!busyRemoveId}
              onclick={() => askRemove(m)}
            />
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
  {#if space.mode === 'business' && !owner}
    <p class="v3-note">{t('Hanya Owner yang dapat mengubah peran, mengeluarkan anggota, atau membuat kode undangan. Lihat menu Tim untuk penjelasan peran.', 'Only the Owner can change roles, remove members, or create invite codes. See the Team menu for role descriptions.')}</p>
  {/if}
  {#if space.mode === 'business' && owner}
    <p class="v3-note">{t('Ubah peran anggota (Manager/Admin) dan kelola tim di halaman ', 'Change member roles (Manager/Admin) and manage the team on the ')}<a href={base + '/tim'}>{t('Tim', 'Team')}</a>.</p>
  {/if}
</section>

{#if canInvite}
  <section class="v3-card" aria-label={t('Undangan anggota', 'Member invitations')}>
    <div class="v3-sechead">
      <h2 class="v3-sectitle">{t('Undangan', 'Invitations')}</h2>
      {#if activeInvites.length}<Badge tone="accent">{t(activeInvites.length + ' kode aktif', activeInvites.length + ' active codes')}</Badge>{/if}
    </div>
    <p class="v3-hint">
      {#if space.mode === 'couple'}
        {t('Buat kode 6 digit. Bagikan kode ke pasanganmu. Pasanganmu bisa bergabung lewat “Gabung dengan kode” di halaman ini.', 'Create a 6-digit code and share it with your partner. They can join via the “Join with a code” menu on this page.')}
      {:else}
        {t('Buat kode 6 digit. Bagikan kode ke anggota baru. Kode berlaku selama 24 jam dan bisa dipakai 1 kali.', 'Create a 6-digit code and share it with a new member. The code is valid for 24 hours and can only be used once.')}
      {/if}
    </p>

    {#if inviteError}
      <div class="bd-alert bd-alert--error" role="alert">
        <Icon name="error" class="bd-alert__icon" />
        <div class="bd-alert__body"><span>{inviteError}</span></div>
      </div>
    {/if}

    <form class="v3-inline-edit" onsubmit={(e) => { e.preventDefault(); void makeInvite(); }}>
      {#if space.mode === 'business'}
        <Select label={t('Peran anggota baru', 'New member role')} bind:value={inviteRole} options={roleOptions} />
      {/if}
      <Button variant="primary" icon="plus" loading={creatingInvite} disabled={creatingInvite} onclick={makeInvite}>{t('Buat kode undangan', 'Create invite code')}</Button>
    </form>

    {#if created}
      <div class="v3-codebox" aria-live="polite">
        <span class="v3-note">{t('Kode undangan', 'Invite code')} {created.role ? '· ' + roleLabel(created.role) : ''}</span>
        <span class="v3-code">{created.code}</span>
        <span class="v3-note">{expiryLabel(created.expires_at)}</span>
        <div class="v3-actions">
          <Button variant="secondary" icon="copy" onclick={() => copyCode(created!.code)} disabled={isExpired(created.expires_at)}>{t('Salin kode', 'Copy code')}</Button>
        </div>
      </div>
    {/if}

    {#if activeInvites.length > 0}
      <div class="v3-fields">
        <h3 class="v3-sectitle v3-sectitle--sm">{t('Kode undangan tertunda', 'Pending invite codes')}</h3>
        <ul class="v3-list">
          {#each activeInvites as v (v.id)}
            {@const expired = isExpired(v.expires_at)}
            <li>
              <div class="v3-li__body">
                <span class="v3-li__title v3-mono" style="letter-spacing:.16em">{v.code}</span>
                <span class="v3-li__sub">
                  {#if space.mode === 'business' && v.role}{roleLabel(v.role)} · {/if}{expired ? t('Sudah kedaluwarsa', 'Expired') : expiryLabel(v.expires_at)}
                </span>
              </div>
              <div class="v3-row" style="flex-wrap:nowrap">
                {#if expired}<Badge tone="neutral">{t('Kedaluwarsa', 'Expired')}</Badge>{/if}
                <Button variant="ghost" size="sm" icon="copy" class="v3-icon-btn" aria-label={t('Salin kode ' + v.code, 'Copy code ' + v.code)} disabled={expired} onclick={() => copyCode(v.code)} />
                <Button variant="ghost" size="sm" icon="trash" class="v3-icon-btn" aria-label={t('Cabut kode undangan ' + v.code, 'Revoke code ' + v.code)} loading={busyInviteId === v.id} disabled={!!busyInviteId} onclick={() => revoke(v)} />
              </div>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </section>
{/if}

<ConfirmDialog
  bind:open={confirmRemove}
  title={t('Keluarkan anggota?', 'Remove member?')}
  message={removing ? t('Bendahara akan mengeluarkan ' + removing.display_name + ' dari ruang ini. Anggota itu tidak bisa lagi mengakses data ruang ini.', removing.display_name + ' will be removed from this space and lose access to its data.') : ''}
  confirmLabel={t('Keluarkan anggota', 'Remove')}
  danger
  onconfirm={doRemove}
  oncancel={() => (removing = null)}
/>
