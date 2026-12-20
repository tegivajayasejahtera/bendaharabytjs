<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { pageTitle } from '$lib/i18n/strings';
  import { session } from '$lib/stores/session.svelte';
  import { switchSpace } from '$lib/ui/spaceSwitch';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import SpaceCreateJoin from '$lib/features/v3-modes/ruang/SpaceCreateJoin.svelte';
  import SpaceEditor from '$lib/features/v3-modes/ruang/SpaceEditor.svelte';
  import SpacePeople from '$lib/features/v3-modes/ruang/SpacePeople.svelte';
  import {
    getSpace, type Space, type SpaceDetail, type SpaceMember, type SpaceInvite
  } from '$lib/features/v3-modes/api';
  import { modeLabel, roleLabel, errorText, initialsOf, isOwnerNow } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  const spaces = $derived.by(() => {
    const raw = ((session.spaces ?? []) as unknown) as Space[];
    if (raw.length) return raw;
    const l = session.me?.ledger;
    if (!l) return [] as Space[];
    const me = session.me;
    const fallback: Space = {
      id: l.id,
      name: l.name,
      mode: l.mode,
      role: me?.member.public_role ?? me?.member.role ?? 'member',
      base_currency: l.base_currency,
      logo: l.logo ?? '',
      is_owner: session.publicRole === 'owner',
      org_pin_enabled: l.org_pin_enabled,
      review_threshold: l.review_threshold,
      approval_required: l.approval_required,
      approval_threshold: l.approval_threshold,
      profile: (l.profile ?? {}) as Record<string, string>
    };
    return [fallback];
  });
  const activeId = $derived(session.me?.ledger.id ?? session.me?.active_space_id ?? '');
  const activeSpace = $derived(spaces.find((s) => s.id === activeId) ?? null);

  let detail = $state<SpaceDetail | null>(null);
  let members = $state<SpaceMember[]>([]);
  let invites = $state<SpaceInvite[]>([]);
  let loading = $state(false);
  let loadError = $state('');

  async function loadDetail() {
    if (!activeId || activeSpace?.mode === 'personal') {
      loading = false;
      loadError = '';
      detail = null;
      return;
    }
    loading = true;
    loadError = '';
    try {
      const res = await getSpace(activeId);
      detail = res;
      members = res.members ?? [];
      invites = res.invites ?? [];
    } catch (e) {
      loadError = errorText(e, t('Pengaturan ruang tidak dapat dimuat.', 'Space settings could not be loaded.'));
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadDetail();
  });

  const owner = $derived(isOwnerNow() || detail?.space.is_owner === true);

  function syncSession(sp: Space) {
    const me = session.me;
    if (!me) return;
    const list = (me.spaces ?? []) as unknown as Space[];
    const found = list.find((s) => s.id === sp.id);
    if (found) Object.assign(found, sp);
    if (me.ledger.id === sp.id) {
      me.ledger.name = sp.name;
      if (sp.logo !== undefined) me.ledger.logo = sp.logo;
      if (sp.review_threshold !== undefined) me.ledger.review_threshold = sp.review_threshold;
      if (sp.approval_required !== undefined) me.ledger.approval_required = sp.approval_required;
      if (sp.approval_threshold !== undefined) me.ledger.approval_threshold = sp.approval_threshold;
      if (sp.org_pin_enabled !== undefined) me.ledger.org_pin_enabled = sp.org_pin_enabled;
      if (sp.profile !== undefined && me.ledger.profile !== undefined) me.ledger.profile = { ...sp.profile };
    }
  }

  function onSpaceUpdated(updated: Space) {
    if (detail) detail = { ...detail, space: { ...detail.space, ...updated } };
    syncSession(updated);
  }
</script>

<svelte:head><title>{pageTitle(t('Ruang & anggota', 'Space & members'))}</title></svelte:head>

<div class="bd-page v3-page">
  <p class="v3-hint">{t('Kelola ruang Pribadi, Pasangan, dan Bisnis dalam satu akun. Setiap ruang punya data, anggota, dan aturan sendiri.', 'Manage Personal, Couple, and Business spaces in one account. Each space has its own data, members, and rules.')}</p>

  <section aria-label={t('Daftar ruang', 'Space list')}>
    <div class="v3-sechead" style="margin-bottom:var(--space-3)">
      <h2 class="v3-sectitle">{t('Ruang kamu', 'Your spaces')}</h2>
      <Badge tone="neutral">{t(spaces.length + ' ruang', spaces.length + ' spaces')}</Badge>
    </div>
    {#if spaces.length === 0}
      <div class="v3-quiet">{t('Belum ada ruang. Buat ruang pasangan atau bisnis di bawah.', 'No spaces yet. Create a couple or business space below.')}</div>
    {:else}
      <div class="v3-grid--2">
        {#each spaces as sp (sp.id)}
          <article class="v3-card {sp.id === activeId ? 'v3-card--accent' : ''}">
            <div class="v3-spread">
              <div class="v3-row" style="flex-wrap:nowrap;min-width:0">
                {#if sp.logo}
                  <img class="v3-thumb" src={sp.logo} alt={t('Logo ', 'Logo ') + sp.name} />
                {:else}
                  <span class="v3-avatar v3-avatar--lg" aria-hidden="true">{initialsOf(sp.name)}</span>
                {/if}
                <div class="v3-li__body">
                  <span class="v3-li__title">{sp.name}</span>
                  <div class="v3-row">
                    <Badge tone={sp.mode === 'business' ? 'accent' : sp.mode === 'couple' ? 'success' : 'neutral'}>{modeLabel(sp.mode)}</Badge>
                    {#if sp.role && sp.role !== 'owner'}<Badge tone="neutral">{roleLabel(sp.role)}</Badge>{/if}
                    {#if sp.member_count}<Badge tone="neutral">{t(sp.member_count + ' anggota', sp.member_count + ' members')}</Badge>{/if}
                  </div>
                </div>
              </div>
              {#if sp.id === activeId}
                <Badge tone="success"><Icon name="check" size="sm" /> {t('Aktif', 'Active')}</Badge>
              {:else}
                <Button variant="secondary" size="sm" icon="arrow-right" aria-label={t('Buka ruang ' + sp.name, 'Open space ' + sp.name)} onclick={() => switchSpace(sp.id)}>{t('Buka', 'Open')}</Button>
              {/if}
            </div>
          </article>
        {/each}
      </div>
    {/if}
  </section>

  <SpaceCreateJoin />

  {#if activeSpace?.mode === 'personal'}
    <section class="v3-card" aria-label={t('Ruang Pribadi', 'Personal Space')}>
      <div class="v3-row" style="flex-wrap:nowrap;align-items:flex-start">
        <Icon name="lock" />
        <div class="v3-li__body">
          <h2 class="v3-sectitle">{t('Ruang Pribadi', 'Personal Space')}</h2>
          <p class="v3-hint">{t('Ruang Pribadi hanya untukmu dan pengaturannya tidak diubah dari halaman ini. Fitur pasangan dan bisnis ada di ruang Pasangan atau Bisnis — buat salah satunya di atas lalu buka ruangnya.', 'Personal Space is only for you and its settings cannot be changed from this page. Couple and business features live in a Couple or Business space — create one above and open it.')}</p>
          <p class="v3-hint">{t('Dompet di ruang Pribadi juga dipakai sebagai sumber dompet untuk fitur Prive di ruang Bisnis.', 'Wallets in Personal Space are also used as the wallet source for the Prive feature in Business spaces.')}</p>
        </div>
      </div>
    </section>
  {:else if activeId && activeSpace}
    <section aria-label={t('Ruang aktif', 'Active space')}>
      <div class="v3-sechead" style="margin-bottom:var(--space-3)">
        <h2 class="v3-sectitle">{t('Ruang aktif: ', 'Active space: ')}{activeSpace.name}</h2>
        <Badge tone="accent">{modeLabel(activeSpace.mode)}</Badge>
      </div>
      <ModeState loading={loading} error={loadError} onretry={loadDetail} label={t('Memuat pengaturan ruang…', 'Loading space settings…')} />
      {#if !loading && !loadError && detail}
        {#key detail.space.id}
          <div class="v3-fields">
            <SpaceEditor space={detail.space} onupdated={onSpaceUpdated} />
            <SpacePeople
              space={detail.space}
              {members}
              {invites}
              {owner}
              onmembers={(m) => (members = m)}
              oninvites={(i) => (invites = i)}
            />
          </div>
        {/key}
      {/if}
    </section>

    {#if detail}
      <section aria-label={t('Menu lanjutan ruang', 'More space options')}>
        <div class="v3-sechead" style="margin-bottom:var(--space-3)">
          <h2 class="v3-sectitle">{t('Menu ruang', 'Space menu')}</h2>
        </div>
        {#if detail.space.mode === 'business'}
          <div class="v3-grid--2">
            <a class="v3-card v3-linkcard" href={base + '/tim'}>
              <span class="v3-row" style="flex-wrap:nowrap">
                <span class="v3-avatar" aria-hidden="true"><Icon name="users" /></span>
                <span class="v3-li__body">
                  <span class="v3-li__title">{t('Tim & peran', 'Team & roles')}</span>
                  <span class="v3-li__sub">{owner ? t('Atur peran Manager/Admin, keluarkan anggota, dan buat kode undangan.', 'Set Manager/Admin roles, remove members, and create invite codes.') : t('Lihat anggota dan penjelasan peran.', 'View members and role descriptions.')}</span>
                </span>
              </span>
            </a>
            {#if owner}
              <a class="v3-card v3-linkcard" href={base + '/prive'}>
                <span class="v3-row" style="flex-wrap:nowrap">
                  <span class="v3-avatar" aria-hidden="true"><Icon name="arrow-right-left" /></span>
                  <span class="v3-li__body">
                    <span class="v3-li__title">{t('Prive', 'Prive')}</span>
                    <span class="v3-li__sub">{t('Hubungkan dompet pribadi dan catat setoran atau penarikan Owner.', 'Link a personal wallet and record Owner deposits or withdrawals.')}</span>
                  </span>
                </span>
              </a>
            {/if}
          </div>
        {:else}
          <div class="v3-grid--2">
            <a class="v3-card v3-linkcard" href={base + '/keluarga'}>
              <span class="v3-row" style="flex-wrap:nowrap">
                <span class="v3-avatar" aria-hidden="true"><Icon name="users" /></span>
                <span class="v3-li__body">
                  <span class="v3-li__title">{t('Ringkasan keluarga', 'Family summary')}</span>
                  <span class="v3-li__sub">{t('Kekayaan bersih, arus kas periode ini, dan mode presentasi.', 'Net worth, this period\'s cash flow, and presentation mode.')}</span>
                </span>
              </span>
            </a>
            <a class="v3-card v3-linkcard" href={base + '/konfirmasi'}>
              <span class="v3-row" style="flex-wrap:nowrap">
                <span class="v3-avatar" aria-hidden="true"><Icon name="check" /></span>
                <span class="v3-li__body">
                  <span class="v3-li__title">{t('Konfirmasi transaksi besar', 'Large transaction confirmation')}</span>
                  <span class="v3-li__sub">{t('Transaksi pasanganmu di atas ambang muncul di sini untuk dikonfirmasi.', 'Your partner\'s transactions above the threshold appear here for confirmation.')}</span>
                </span>
              </span>
            </a>
          </div>
        {/if}
      </section>
    {/if}
  {:else if activeId && !activeSpace}
    <ModeState loading={loading} error={loadError} onretry={loadDetail} label={t('Memuat ruang aktif…', 'Loading active space…')} />
  {/if}
</div>
