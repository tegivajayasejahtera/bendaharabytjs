<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { pageTitle } from '$lib/i18n/strings';
  import { session } from '$lib/stores/session.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Select from '$lib/ui/Select.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import {
    getSpace, createInvite, revokeInvite, updateMemberRole, removeMember,
    type SpaceDetail, type SpaceMember, type SpaceInvite
  } from '$lib/features/v3-modes/api';
  import {
    errorText, initialsOf, roleLabel, shortDate, dateOf, expiryLabel, isExpired, isOwnerNow, copyText
  } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  let detail = $state<SpaceDetail | null>(null);
  let members = $state<SpaceMember[]>([]);
  let invites = $state<SpaceInvite[]>([]);
  let loading = $state(true);
  let loadError = $state('');

  let busyMember = $state('');
  let inviteRole = $state('manager');
  let creatingInvite = $state(false);
  let inviteError = $state('');
  let created = $state<SpaceInvite | null>(null);
  let busyInviteId = $state('');

  let confirmOpen = $state(false);
  let removing = $state<SpaceMember | null>(null);

  const spaceId = $derived(session.ledgerId);
  const owner = $derived(isOwnerNow() || detail?.space.is_owner === true);
  const mode = $derived(detail?.space.mode ?? session.mode);
  const activeInvites = $derived(
    invites
      .filter((v) => !v.used_at && !v.revoked_at)
      .slice()
      .sort((a, b) => Number(isExpired(a.expires_at)) - Number(isExpired(b.expires_at)) || (a.expires_at || '').localeCompare(b.expires_at || ''))
  );

  const roleOptions = $derived([
    { value: 'manager', label: t('Manager — catat transaksi, kelola dompet & laporan', 'Manager — record transactions, manage wallets & reports') },
    { value: 'admin', label: t('Admin — hanya mencatat transaksi', 'Admin — record transactions only') }
  ]);

  async function load() {
    loading = true;
    loadError = '';
    try {
      const res = await getSpace(spaceId);
      detail = res;
      members = res.members ?? [];
      invites = res.invites ?? [];
    } catch (e) {
      loadError = errorText(e, t('Data tim tidak dapat dimuat.', 'Team data could not be loaded.'));
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();
  });

  // ------------------------------------------------------------ members

  async function changeRole(m: SpaceMember, role: string) {
    if (busyMember || m.role === role) return;
    busyMember = m.id;
    try {
      const res = await updateMemberRole(spaceId, m.id, role);
      const next = res.member?.role ?? role;
      members = members.map((x) => (x.id === m.id ? { ...x, role: next } : x));
      toast(t('Peran ' + m.display_name + ' diubah menjadi ' + roleLabel(next) + '.', m.display_name + '\'s role was changed to ' + roleLabel(next) + '.'), { tone: 'success' });
    } catch (e) {
      toast(errorText(e, t('Peran anggota tidak dapat diubah.', 'Member role could not be changed.')), { tone: 'error' });
    } finally {
      busyMember = '';
    }
  }

  function askRemove(m: SpaceMember) {
    removing = m;
    confirmOpen = true;
  }

  async function doRemove() {
    const target = removing;
    if (!target) return;
    try {
      await removeMember(spaceId, target.id);
      members = members.filter((m) => m.id !== target.id);
      toast(t(target.display_name + ' dikeluarkan dari ruang.', target.display_name + ' was removed from the space.'), { tone: 'success' });
    } catch (e) {
      toast(errorText(e, t('Anggota tidak dapat dikeluarkan.', 'Member could not be removed.')), { tone: 'error' });
    }
  }

  // ------------------------------------------------------------ invites

  async function makeInvite() {
    if (creatingInvite) return;
    creatingInvite = true;
    inviteError = '';
    try {
      const res = await createInvite(spaceId, inviteRole);
      const inv: SpaceInvite = { id: res.id ?? 'new-' + Date.now(), code: res.code, role: res.role, expires_at: res.expires_at };
      invites = [inv, ...invites];
      created = inv;
      toast(t('Kode undangan dibuat.', 'Invite code created.'), { tone: 'success' });
    } catch (e) {
      inviteError = errorText(e, t('Kode undangan tidak dapat dibuat.', 'Invite code could not be created.'));
    } finally {
      creatingInvite = false;
    }
  }

  async function revoke(inv: SpaceInvite) {
    if (busyInviteId) return;
    busyInviteId = inv.id;
    try {
      await revokeInvite(spaceId, inv.id);
      invites = invites.filter((v) => v.id !== inv.id);
      if (created?.id === inv.id) created = null;
      toast(t('Kode undangan dicabut.', 'Invite code revoked.'), { tone: 'success' });
    } catch (e) {
      toast(errorText(e, t('Kode undangan tidak dapat dicabut.', 'Invite code could not be revoked.')), { tone: 'error' });
    } finally {
      busyInviteId = '';
    }
  }

  async function copyCode(code: string) {
    const ok = await copyText(code);
    toast(ok ? t('Kode undangan disalin.', 'Invite code copied.') : t('Tidak bisa menyalin otomatis. Salin secara manual.', 'Could not copy automatically. Please copy it manually.'), { tone: ok ? 'success' : 'warning' });
  }
</script>

<svelte:head><title>{pageTitle(t('Tim', 'Team'))}</title></svelte:head>

<div class="bd-page v3-page">
  <ModeState loading={loading} error={loadError} onretry={load} label={t('Memuat data tim…', 'Loading team data…')} />

  {#if !loading && !loadError && detail}
    <section class="v3-card" aria-label={t('Ringkasan ruang', 'Space summary')}>
      <div class="v3-row" style="flex-wrap:nowrap">
        {#if detail.space.logo}
          <img class="v3-thumb" src={detail.space.logo} alt={t('Logo ', 'Logo ') + detail.space.name} style="width:52px;height:52px;border-radius:var(--radius-md)" />
        {:else}
          <span class="v3-avatar v3-avatar--lg" aria-hidden="true">{initialsOf(detail.space.name)}</span>
        {/if}
        <div class="v3-li__body">
          <span class="v3-li__title" style="font-family:var(--font-display);font-size:var(--text-h5-size)">{detail.space.name}</span>
          <div class="v3-row">
            <Badge tone="accent">{mode === 'business' ? t('Ruang Bisnis', 'Business Space') : mode === 'couple' ? t('Ruang Pasangan', 'Couple Space') : t('Ruang Pribadi', 'Personal Space')}</Badge>
            <Badge tone="neutral">{t(members.length + ' anggota', members.length + ' members')}</Badge>
            {#if owner}<Badge tone="success"><Icon name="shield" size="sm" /> {t('Owner', 'Owner')}</Badge>{/if}
          </div>
        </div>
      </div>
      {#if !owner}
        <Alert tone="info" title={t('Hanya Owner yang dapat mengelola tim', 'Only the Owner can manage the team')}>
          {t('Kamu bisa melihat daftar anggota dan perannya. Hanya Owner yang bisa mengubah peran, mengeluarkan anggota, dan membuat kode undangan.', 'You can view the member list and their roles. Only the Owner can change roles, remove members, and create invite codes.')}
        </Alert>
      {/if}
    </section>

    <section aria-label={t('Anggota tim', 'Team members')}>
      <div class="v3-sechead" style="margin-bottom:var(--space-3)">
        <h2 class="v3-sectitle">{t('Anggota & peran', 'Members & roles')}</h2>
        <Badge tone="neutral">{t(members.length + ' orang', members.length + ' people')}</Badge>
      </div>
      <div class="v3-card">
        <ul class="v3-list">
          {#each members as m (m.id)}
            <li>
              <span class="v3-avatar" aria-hidden="true">{initialsOf(m.display_name)}</span>
              <div class="v3-li__body">
                <span class="v3-li__title">{m.display_name}{#if m.is_self} <span class="v3-note">{t('(kamu)', '(you)')}</span>{/if}</span>
                <span class="v3-li__sub">
                  {#if m.email}{m.email} · {/if}{m.joined_at ? t('bergabung ' + shortDate(dateOf(m.joined_at)), 'joined ' + shortDate(dateOf(m.joined_at))) : t('anggota ruang', 'space member')}
                </span>
                <div class="v3-row" style="margin-top:var(--space-1)">
                  {#if m.is_owner}
                    <Badge tone="accent"><Icon name="shield" size="sm" /> {t('Owner', 'Owner')}</Badge>
                  {:else if owner && !m.is_self}
                    {#if m.role !== 'manager' && m.role !== 'admin'}
                      <Badge tone="neutral">{roleLabel(m.role)}</Badge>
                    {/if}
                    <div class="v3-role-switch" role="group" aria-label={t('Peran ' + m.display_name, 'Role for ' + m.display_name)}>
                      <button type="button" class="v3-role-btn" aria-pressed={m.role === 'manager'} disabled={busyMember === m.id} onclick={() => changeRole(m, 'manager')}>Manager</button>
                      <button type="button" class="v3-role-btn" aria-pressed={m.role === 'admin'} disabled={busyMember === m.id} onclick={() => changeRole(m, 'admin')}>Admin</button>
                    </div>
                    {#if busyMember === m.id}<span class="v3-note">{t('Menyimpan…', 'Saving…')}</span>{/if}
                  {:else}
                    <Badge tone={m.role === 'manager' ? 'accent' : 'neutral'}>{roleLabel(m.role)}</Badge>
                  {/if}
                </div>
              </div>
              {#if owner && !m.is_owner && !m.is_self}
                <Button variant="ghost" size="sm" icon="trash" class="v3-icon-btn" aria-label={t('Keluarkan ' + m.display_name, 'Remove ' + m.display_name)} disabled={busyMember === m.id} onclick={() => askRemove(m)} />
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    </section>

    {#if owner}
      <section aria-label={t('Undangan anggota', 'Member invitations')}>
        <div class="v3-sechead" style="margin-bottom:var(--space-3)">
          <h2 class="v3-sectitle">{t('Undang anggota', 'Invite members')}</h2>
          {#if activeInvites.length}<Badge tone="accent">{t(activeInvites.length + ' kode aktif', activeInvites.length + ' active codes')}</Badge>{/if}
        </div>
        <div class="v3-split">
          <div class="v3-card">
            <h3 class="v3-sectitle v3-sectitle--sm">{t('Buat kode undangan', 'Create invite code')}</h3>
            <p class="v3-hint">{t('Kode terdiri dari 6 digit. Kode berlaku 24 jam dan hanya bisa dipakai sekali. Bagikan kode kepada orang yang diundang.', 'The code is 6 digits, single-use, and valid for 24 hours. Share it with the person you want to invite.')}</p>
            {#if inviteError}
              <div class="bd-alert bd-alert--error" role="alert">
                <Icon name="error" class="bd-alert__icon" />
                <div class="bd-alert__body"><span>{inviteError}</span></div>
              </div>
            {/if}
            <Select label={t('Peran anggota baru', 'New member role')} bind:value={inviteRole} options={roleOptions} />
            <div class="v3-actions">
              <Button variant="primary" icon="plus" loading={creatingInvite} disabled={creatingInvite} onclick={makeInvite}>{t('Buat kode undangan', 'Create invite code')}</Button>
            </div>

            {#if created}
              <div class="v3-codebox" aria-live="polite">
                <span class="v3-note">{t('Kode undangan', 'Invite code')} {roleLabel(created.role)}</span>
                <span class="v3-code">{created.code}</span>
                <span class="v3-note">{expiryLabel(created.expires_at)}</span>
                <Button variant="secondary" icon="copy" onclick={() => copyCode(created!.code)} disabled={isExpired(created.expires_at)}>{t('Salin kode', 'Copy code')}</Button>
              </div>
            {/if}
          </div>

          <div class="v3-card">
            <h3 class="v3-sectitle v3-sectitle--sm">{t('Kode undangan belum dipakai', 'Pending invite codes')}</h3>
            {#if activeInvites.length === 0}
              <p class="v3-quiet">{t('Belum ada kode undangan untuk dipakai.', 'No invite codes are waiting to be used.')}</p>
            {:else}
              <ul class="v3-list">
                {#each activeInvites as v (v.id)}
                  {@const expired = isExpired(v.expires_at)}
                  <li>
                    <div class="v3-li__body">
                      <span class="v3-li__title v3-mono" style="letter-spacing:.16em">{v.code}</span>
                      <span class="v3-li__sub">
                        {roleLabel(v.role)} · {expired ? t('Sudah kedaluwarsa', 'Expired') : expiryLabel(v.expires_at)}
                      </span>
                      {#if expired}<Badge tone="neutral">{t('Kedaluwarsa', 'Expired')}</Badge>{/if}
                    </div>
                    <div class="v3-row" style="flex-wrap:nowrap">
                      <Button variant="ghost" size="sm" icon="copy" class="v3-icon-btn" aria-label={t('Salin kode ' + v.code, 'Copy code ' + v.code)} disabled={expired} onclick={() => copyCode(v.code)} />
                      <Button variant="ghost" size="sm" icon="trash" class="v3-icon-btn" aria-label={t('Cabut kode ' + v.code, 'Revoke code ' + v.code)} loading={busyInviteId === v.id} disabled={!!busyInviteId} onclick={() => revoke(v)} />
                    </div>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        </div>
      </section>
    {/if}

    <section aria-label={t('Peran dan izin', 'Roles and permissions')}>
      <div class="v3-sechead" style="margin-bottom:var(--space-3)">
        <h2 class="v3-sectitle">{t('Peran & izin', 'Roles & permissions')}</h2>
      </div>
      <div class="v3-grid--3">
        <article class="v3-card">
          <Badge tone="accent"><Icon name="shield" size="sm" /> {t('Owner', 'Owner')}</Badge>
          <p class="v3-hint">{t('Akses penuh. Owner bisa mengelola ruang, anggota, undangan, aturan persetujuan, PIN organisasi, dan Prive. Owner juga bisa menyetujui, menolak, atau menghapus transaksi.', 'Full access: manage the space, members, invitations, approval rules, organization PIN, and Prive. Approve or reject transactions and delete transactions.')}</p>
        </article>
        <article class="v3-card">
          <Badge tone="accent">{t('Manager', 'Manager')}</Badge>
          <p class="v3-hint">{t('Manager bisa mencatat dan mengubah transaksi, mengelola dompet dan kategori, serta melihat dan mengekspor laporan. Manager tidak bisa menyetujui transaksi atau mengelola anggota.', 'Record and edit transactions, manage wallets and categories, view and export reports. Cannot approve transactions or manage members.')}</p>
        </article>
        <article class="v3-card">
          <Badge tone="neutral">{t('Admin', 'Admin')}</Badge>
          <p class="v3-hint">{t('Admin hanya bisa mencatat transaksi dan melihat data. Admin tidak bisa mengubah dompet, kategori, atau pengaturan ruang.', 'Only record transactions and view data. Cannot change wallets, categories, or space settings.')}</p>
        </article>
      </div>
      <Alert tone="info" class="v3-alert-gap">{t('Hanya Owner yang bisa menyetujui atau menghapus transaksi, serta mengubah pengaturan ruang.', 'Transaction approval, transaction deletion, and space settings can only be done by the Owner.')}</Alert>
    </section>

    <div class="v3-actions">
      <Button variant="secondary" icon="settings" href={base + '/ruang'}>{t('Ruang & anggota', 'Space & members')}</Button>
      <Button variant="ghost" icon="checklist" href={base + '/persetujuan'}>{t('Buka Persetujuan', 'Open Approvals')}</Button>
    </div>
  {/if}
</div>

<ConfirmDialog
  bind:open={confirmOpen}
  title={t('Keluarkan anggota?', 'Remove member?')}
  message={removing ? t(removing.display_name + ' akan dikeluarkan dari ruang ini. Setelah itu, anggota ini tidak bisa mengakses data ruang.', removing.display_name + ' will be removed from this space and lose access to its data.') : ''}
  confirmLabel={t('Keluarkan anggota', 'Remove')}
  danger
  onconfirm={doRemove}
  oncancel={() => (removing = null)}
/>
