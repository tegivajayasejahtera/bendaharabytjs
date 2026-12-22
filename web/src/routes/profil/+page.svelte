<script lang="ts">
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { pageTitle } from '$lib/i18n/strings';
  import { formatDate } from '$lib/i18n/format';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Meter from '$lib/ui/Meter.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { getGamification, type Gamification } from '$lib/features/v3-wealth/api';
  import {
    BADGE_ICONS, initialsOf, errorText
  } from '$lib/features/v3-wealth/shared';
  import { modeLabel, roleLabel } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  let data = $state<Gamification | null>(null);
  let loading = $state(true);
  let loadError = $state('');

  async function load() {
    loading = true;
    loadError = '';
    try {
      data = await getGamification();
    } catch (e) {
      loadError = errorText(e, t('Profil dan pencapaian tidak dapat dimuat.', 'Profile and achievements could not be loaded.'));
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();
  });

  function normMode(m?: string | null): 'personal' | 'couple' | 'business' {
    if (m === 'household' || m === 'couple') return 'couple';
    if (m === 'organisation' || m === 'organization' || m === 'business') return 'business';
    return 'personal';
  }

  const me = $derived(session.me);
  const name = $derived(me?.user.display_name || me?.member.display_name || t('Pengguna', 'User'));
  const email = $derived(me?.user.email || me?.user.username || '');
  const role = $derived(session.publicRole);
  const activeSpace = $derived(me?.spaces?.find((s) => s.id === me.active_space_id) ?? me?.spaces?.find((s) => s.id === me?.ledger.id) ?? null);
  const spaces = $derived.by(() => {
    const list = me?.spaces ?? [];
    if (list.length) {
      return list.map((s) => ({ id: s.id, name: s.name || t('Ruang', 'Space'), mode: normMode(s.mode), role: s.role }));
    }
    return me ? [{ id: me.ledger.id, name: me.ledger.name, mode: normMode(me.ledger.mode), role: me.member.role }] : [];
  });
  const spaceCounts = $derived({
    total: spaces.length,
    personal: spaces.filter((s) => s.mode === 'personal').length,
    couple: spaces.filter((s) => s.mode === 'couple').length,
    business: spaces.filter((s) => s.mode === 'business').length
  });

  const streak = $derived(data?.streak ?? 0);
  const longest = $derived(data?.longest_streak ?? 0);
  const level = $derived(data?.level ?? null);
  const nextLevel = $derived(data?.next_level ?? null);
  const badges = $derived(data?.badges ?? []);
  const earnedBadges = $derived(badges.filter((b) => b.earned));
  const levelProgress = $derived.by(() => {
    if (!level) return 0;
    if (!nextLevel) return 100;
    const nextThreshold = streak + (level.next_days ?? 0);
    const span = Math.max(1, nextThreshold - level.min_days);
    const current = Math.max(0, Math.min(span, streak - level.min_days));
    return Math.round((current / span) * 100);
  });
  const pinEnabled = $derived(!!me?.pin?.enabled);

  function badgeIcon(key: string): string {
    return BADGE_ICONS[key] ?? 'target';
  }
</script>

<svelte:head><title>{pageTitle(t('Profil', 'Profile'))}</title></svelte:head>

<div class="bd-page vw-page">
  <section class="vw-profile" aria-label={t('Profil pengguna', 'User profile')}>
    <span class="vw-profile__avatar" aria-hidden="true">{initialsOf(name)}</span>
    <div class="vw-profile__body">
      <h1 class="vw-profile__name">{name}</h1>
      <span class="vw-profile__email">{email}</span>
      <div class="vw-profile__chips">
        <span class="vw-chip"><Icon name="user" size="sm" /> {roleLabel(role)}</span>
        {#if activeSpace}
          <span class="vw-chip"><Icon name="users" size="sm" /> {activeSpace.name} · {modeLabel(activeSpace.mode)}</span>
        {/if}
        <span class="vw-chip"><Icon name={pinEnabled ? 'lock' : 'shield'} size="sm" /> PIN {pinEnabled ? t('aktif', 'active') : t('belum aktif', 'not active')}</span>
      </div>
    </div>
    <Button variant="secondary" icon="shield" href={base + '/preferensi'}>{t('Preferensi & keamanan', 'Preferences & security')}</Button>
  </section>

  <ModeState loading={loading} error={loadError} onretry={() => load()} label={t('Memuat profil dan pencapaian…', 'Loading profile and achievements…')} />

  {#if data}
    <div class="vw-profile-grid">
      <section class="v3-card v3-card--pad vw-level" aria-label={t('Level dan hari aktif berturut-turut', 'Level and streak')}>
        <div class="vw-level__top">
          <div>
            <span class="v3-note">{t('Level', 'Level')} {level ? level.index + 1 : 1}</span>
            <h2 class="vw-level__name">{level?.name ?? t('Benih', 'Seed')}</h2>
          </div>
          <Badge tone="accent">{t('Level', 'Level')} {level ? level.index + 1 : 1}</Badge>
        </div>
        <Meter value={levelProgress} max={100} status={nextLevel ? 'accent' : 'ok'} label={t('Kemajuan level ' + (level?.name ?? '') + ': ' + levelProgress + ' persen', 'Level progress ' + (level?.name ?? '') + ' ' + levelProgress + ' percent')} />
        {#if nextLevel && level}
          <p class="v3-hint">
            {level.next_days > 0 ? t('Butuh ' + level.next_days + ' hari aktif lagi untuk naik ke ' + nextLevel + '.', level.next_days + ' more active days to reach ' + nextLevel + '.') : t('Terus catat setiap hari untuk naik ke ' + nextLevel + '.', 'Consistent! Keep the streak going to reach ' + nextLevel + '.')}
          </p>
        {:else}
          <p class="v3-hint">{t('Kamu sudah mencapai level tertinggi. Pertahankan kebiasaan mencatat!', 'You have reached the highest level. Keep up the recording habit!')}</p>
        {/if}
        <div class="vw-stats">
          <div class="vw-stat">
            <span class="vw-stat__icon"><Icon name="zap" size="sm" /></span>
            <span class="vw-stat__body"><span class="vw-stat__label">{t('Hari aktif berturut-turut saat ini', 'Current streak')}</span><span class="vw-stat__value">{streak} {t('hari', 'days')}</span></span>
          </div>
          <div class="vw-stat">
            <span class="vw-stat__icon"><Icon name="calendar" size="sm" /></span>
            <span class="vw-stat__body"><span class="vw-stat__label">{t('Hari aktif berturut-turut terpanjang', 'Longest streak')}</span><span class="vw-stat__value">{longest} {t('hari', 'days')}</span></span>
          </div>
          <div class="vw-stat">
            <span class="vw-stat__icon"><Icon name="receipt" size="sm" /></span>
            <span class="vw-stat__body"><span class="vw-stat__label">{t('Transaksi dicatat', 'Transactions recorded')}</span><span class="vw-stat__value">{data.summary.transactions.toLocaleString('id-ID')}</span></span>
          </div>
          <div class="vw-stat">
            <span class="vw-stat__icon"><Icon name="clock" size="sm" /></span>
            <span class="vw-stat__body"><span class="vw-stat__label">{t('Hari aktif', 'Active days')}</span><span class="vw-stat__value">{data.summary.active_days.toLocaleString('id-ID')}</span></span>
          </div>
        </div>
      </section>

      <section class="v3-card v3-card--pad vw-level" aria-label={t('Ruang aktif', 'Active spaces')}>
        <div class="vw-level__top">
          <h2 class="v3-sectitle">{t('Ruang aktif', 'Active spaces')}</h2>
          <a class="bd-link" href={base + '/ruang'}>{t('Kelola ruang', 'Manage spaces')}</a>
        </div>
        <p class="v3-hint">{t('Kamu tergabung di ' + spaceCounts.total + ' ruang: ' + spaceCounts.personal + ' Pribadi, ' + spaceCounts.couple + ' Pasangan, ' + spaceCounts.business + ' Bisnis.', 'You are in ' + spaceCounts.total + ' spaces: ' + spaceCounts.personal + ' Personal, ' + spaceCounts.couple + ' Couple, ' + spaceCounts.business + ' Business.')}</p>
        <div class="v3-stack" style="gap:var(--space-2)">
          {#each spaces as sp (sp.id)}
            <div class="v3-row" style="justify-content:space-between;width:100%">
              <span class="v3-row" style="gap:var(--space-2);min-width:0">
                <Icon name={sp.mode === 'business' ? 'briefcase' : sp.mode === 'couple' ? 'heart-pulse' : 'user'} size="sm" />
                <span class="v3-li__title" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{sp.name}</span>
              </span>
              <span class="v3-row" style="gap:var(--space-1)">
                <Badge tone="neutral">{modeLabel(sp.mode)}</Badge>
                {#if sp.id === me?.active_space_id || sp.id === me?.ledger.id}<Badge tone="accent">{t('Aktif', 'Active')}</Badge>{/if}
              </span>
            </div>
          {/each}
        </div>
        <div class="v3-divider"></div>
        <div class="v3-row" style="justify-content:space-between;flex-wrap:wrap;gap:var(--space-2)">
          <span class="v3-hint" style="display:inline-flex;align-items:center;gap:var(--space-2)">
            <Icon name={pinEnabled ? 'lock' : 'shield'} size="sm" />
            {pinEnabled ? t('PIN aplikasi aktif.', 'App PIN is active.') : t('PIN aplikasi belum dipasang.', 'App PIN is not set up yet.')}
          </span>
          <Button variant="secondary" size="sm" href={base + '/preferensi'}>{t('Atur PIN', 'Set PIN')}</Button>
        </div>
      </section>
    </div>

    <section class="vw-section" aria-label={t('Lencana', 'Badges')}>
      <div class="vw-sechead">
        <div>
          <h2 class="bd-section-title">{t('Lencana', 'Badges')}</h2>
          <p class="v3-hint">{t(earnedBadges.length + ' dari ' + badges.length + ' lencana diraih.', earnedBadges.length + ' of ' + badges.length + ' badges earned.')}</p>
        </div>
        <Badge tone={earnedBadges.length > 0 ? 'success' : 'neutral'}>{earnedBadges.length}/{badges.length} {t('lencana diraih', 'earned')}</Badge>
      </div>
      <div class="vw-badges">
        {#each badges as b (b.key)}
          <article class="vw-badgecard" class:vw-badgecard--earned={b.earned} class:vw-badgecard--locked={!b.earned}>
            <div class="vw-badgecard__head">
              <span class="vw-badgecard__icon"><Icon name={badgeIcon(b.key)} /></span>
              {#if b.earned}
                <Badge tone="success">{t('Didapat', 'Earned')}</Badge>
              {:else}
                <Badge tone="neutral"><Icon name="lock" size="sm" /> {t('Terkunci', 'Locked')}</Badge>
              {/if}
            </div>
            <h3 class="vw-badgecard__name">{b.name}</h3>
            <p class="vw-badgecard__desc">{b.description}</p>
            <span class="vw-badgecard__foot">
              {#if b.earned && b.earned_at}
                {t('Didapat', 'Earned')} {formatDate(b.earned_at.slice(0, 10))}
              {:else if !b.earned}
                {t('Belum didapat', 'Not yet earned')}
              {:else}
                {t('Sudah didapat', 'Already earned')}
              {/if}
            </span>
          </article>
        {/each}
      </div>
    </section>

    <section class="v3-card v3-card--pad vw-section" aria-label={t('Tautan cepat', 'Quick links')}>
      <h2 class="v3-sectitle v3-sectitle--sm">{t('Tautan cepat', 'Quick links')}</h2>
      <div class="vw-linkrow">
        <Button variant="secondary" icon="shield" href={base + '/preferensi'}>{t('Preferensi & keamanan', 'Preferences & security')}</Button>
        <Button variant="secondary" icon="landmark" href={base + '/aset'}>{t('Aset & investasi', 'Assets & investments')}</Button>
        <Button variant="secondary" icon="paperclip" href={base + '/impor'}>{t('Impor data', 'Import data')}</Button>
        <Button variant="secondary" icon="users" href={base + '/ruang'}>{t('Ruang & anggota', 'Space & members')}</Button>
      </div>
    </section>
  {/if}
</div>
