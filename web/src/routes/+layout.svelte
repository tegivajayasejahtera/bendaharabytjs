<script lang="ts">
  import '$lib/ui/tokens.css';
  import '$lib/ui/ui.css';
  import '$lib/ui/bendahara.css';
  import '$lib/ui/shell.css';
  import type { Component, Snippet } from 'svelte';
  import { onMount, untrack } from 'svelte';
  import { page } from '$app/state';
  import { base } from '$app/paths';
  import { goto, onNavigate, afterNavigate } from '$app/navigation';
  import { fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { ui } from '$lib/stores/ui.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { wealth } from '$lib/stores/wealth.svelte';
  import { prefs } from '$lib/stores/prefs.svelte';
  import { reduced, isReduced } from '$lib/motion/reduced.svelte';
  import { navDirection } from '$lib/motion/transitions';
  import { syncStatus } from '$lib/sync/status.svelte';
  import { cashTotal } from '$lib/stores/selectors';
  import { formatMoney } from '$lib/i18n/format';
  import { langState, t } from '$lib/i18n/lang.svelte';
  import TabBar from '$lib/ui/TabBar.svelte';
  import TickerStrip from '$lib/ui/TickerStrip.svelte';
  import Mark from '$lib/ui/Mark.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import IconButton from '$lib/ui/IconButton.svelte';
  import ToastRegion from '$lib/ui/ToastRegion.svelte';
  import ShellBanners from '$lib/ui/ShellBanners.svelte';
  import SyncIndicator from '$lib/ui/SyncIndicator.svelte';
  import OfflineBar from '$lib/ui/OfflineBar.svelte';
  import Button from '$lib/ui/Button.svelte';
  import AutoBudgetWatcher from '$lib/features/v3-budget/AutoBudgetWatcher.svelte';
  import PinLock from '$lib/ui/PinLock.svelte';
  import { onboardingRedirect } from '$lib/features/setup/onboarding';
  import { hswipe } from '$lib/motion/gestures';
  import { boot, startApp, retryBoot, logout as bootLogout, switchSpace as bootSwitchSpace } from '$lib/boot.svelte';
  import { purgeAllOfflineData, resumeOfflineSync } from '$lib/features/v3-offline';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Skeleton from '$lib/ui/Skeleton.svelte';

  let { children }: { children: Snippet } = $props();
  let showSkel = $state(false);
  let loggingOut = $state(false);
  let bootRequested = false;
  let syncedLangSpace = '';
  let syncedLangValue = '';
  // The add sheet brings the keypad, pickers and receipt compression (~100 KiB of JS). Load it
  // when opened, or on idle after boot, so it never delays the login screen or first paint.
  let AddSheetComp = $state<Component | null>(null);
  let addSheetLoading = false;
  function loadAddSheet() {
    if (addSheetLoading || AddSheetComp) return;
    addSheetLoading = true;
    void import('$lib/features/add/AddSheet.svelte')
      .then((m) => { AddSheetComp = m.default; })
      .catch(() => { addSheetLoading = false; });
  }
  const WEALTH_ROUTES = new Set(['/', '/aset', '/kekayaan', '/keluarga']);

  const path = $derived(page.url.pathname.slice(base.length) || '/');
  const isLogin = $derived(path === '/login' || path.startsWith('/login/'));
  const isSetup = $derived(path === '/setup' || path.startsWith('/setup/'));
  const bare = $derived(isLogin || isSetup);

  // ---------------------------------------------------------------- shell data

  type SpaceMode = 'personal' | 'couple' | 'business';
  interface RawSpace { id: string; name?: string; mode?: string; role?: string; public_role?: string }
  interface MeExtra { spaces?: RawSpace[]; active_space_id?: string }
  const MODE_LABEL: Record<SpaceMode, [string, string]> = {
    personal: ['Pribadi', 'Personal'],
    couple: ['Pasangan', 'Couple'],
    business: ['Bisnis', 'Business']
  };
  const modeLabel = (m: SpaceMode) => t(MODE_LABEL[m][0], MODE_LABEL[m][1]);

  function normMode(m?: string | null): SpaceMode {
    if (m === 'household' || m === 'couple') return 'couple';
    if (m === 'organisation' || m === 'organization' || m === 'business') return 'business';
    return 'personal';
  }

  const spaces = $derived.by(() => {
    const raw = (session.me as unknown as MeExtra | null)?.spaces ?? [];
    const list = raw.map((s) => ({
      id: s.id,
      name: s.name || t('Ruang', 'Space'),
      mode: normMode(s.mode),
      role: s.public_role ?? s.role ?? ''
    }));
    if (list.length) return list;
    const l = session.me?.ledger;
    return l ? [{ id: l.id, name: l.name, mode: normMode(l.mode), role: session.me?.member.role ?? '' }] : [];
  });
  const activeSpaceId = $derived((session.me as unknown as MeExtra | null)?.active_space_id ?? session.me?.ledger.id ?? '');
  const activeSpace = $derived(spaces.find((s) => s.id === activeSpaceId) ?? spaces[0] ?? null);
  const mode = $derived(activeSpace?.mode ?? normMode(session.me?.ledger.mode));
  const baseCurrency = $derived(session.me?.ledger.base_currency ?? 'IDR');
  const balance = $derived(ledger.ready ? cashTotal() : 0);
  const bootStatus = $derived(boot.status as string);

  interface MeLock {
    pin?: { enabled?: boolean; locked?: boolean };
    org_pin?: { required?: boolean; unlocked?: boolean };
  }
  const meLock = $derived(session.me as unknown as MeLock | null);
  const lockMode = $derived<'app' | 'org' | null>(
    meLock?.pin?.locked ? 'app' : meLock?.org_pin?.required && !meLock?.org_pin?.unlocked ? 'org' : null
  );
  const memberName = $derived(session.me?.member.display_name || session.me?.user.display_name || t('Pengguna', 'User'));
  const memberInitial = $derived(memberName.trim().slice(0, 1).toUpperCase() || 'B');
  const SYNC_LABEL: Record<string, [string, string]> = {
    idle: ['Sudah disinkronkan', 'Synced'],
    syncing: ['Menyinkronkan…', 'Syncing…'],
    offline: ['Tidak terhubung', 'Offline'],
    error: ['Sinkronisasi gagal', 'Sync problem'],
    auth: ['Sesi berakhir', 'Session expired']
  };
  const syncLabel = $derived.by(() => {
    const [id, en] = SYNC_LABEL[syncStatus.state] ?? ['Sudah disinkronkan', 'Synced'];
    return t(id, en);
  });

  const primaryNav = $derived([
    { href: '/', label: t('Beranda', 'Home'), icon: 'home' },
    { href: '/akun', label: t('Dompet', 'Wallets'), icon: 'wallet' },
    { href: '/riwayat', label: t('Transaksi', 'Transactions'), icon: 'receipt' },
    { href: '/riwayat?tab=statistik', label: t('Laporan', 'Reports'), icon: 'chart-bar' },
    { href: '/anggaran', label: t('Anggaran', 'Budgets'), icon: 'percent' },
    { href: '/pengingat', label: t('Pengingat', 'Reminders'), icon: 'bell' },
    { href: '/riwayat?tab=kalender', label: t('Kalender', 'Calendar'), icon: 'calendar' },
    { href: '/aset', label: t('Aset', 'Assets'), icon: 'landmark' },
    { href: '/tagihan', label: t('Rutin', 'Recurring'), icon: 'repeat' },
    { href: '/tujuan', label: t('Target', 'Goals'), icon: 'target' },
    { href: '/pinjaman', label: t('Utang dan piutang', 'Debts & Loans'), icon: 'hand-coins' }
  ]);
  const coupleNav = $derived([
    { href: '/jadwal', label: t('Jadwal', 'Schedule'), icon: 'calendar' },
    { href: '/jurnal', label: t('Jurnal', 'Journal'), icon: 'book' },
    { href: '/info', label: t('Info', 'Info'), icon: 'lock' },
    { href: '/simulasi', label: t('Simulasi', 'Simulation'), icon: 'sliders' },
    { href: '/keluarga', label: t('Keluarga', 'Family'), icon: 'users' },
    { href: '/konfirmasi', label: t('Konfirmasi', 'Confirmations'), icon: 'check' }
  ]);
  const businessNav = $derived([
    { href: '/persetujuan', label: t('Persetujuan', 'Approvals'), icon: 'checklist' },
    { href: '/tim', label: t('Tim', 'Team'), icon: 'users' },
    { href: '/prive', label: t('Prive', 'Owner Draws'), icon: 'arrow-right-left' },
    { href: '/laba-rugi', label: t('Laba-Rugi', 'Profit & Loss'), icon: 'chart-bar' }
  ]);
  const modeNav = $derived(mode === 'couple' ? coupleNav : mode === 'business' ? businessNav : []);
  const lowerNav = $derived([
    { href: '/ruang', label: t('Ruang & anggota', 'Spaces & members'), icon: 'users' },
    { href: '/profil', label: t('Profil', 'Profile'), icon: 'user' },
    { href: '/preferensi', label: t('Preferensi', 'Preferences'), icon: 'sliders' },
    { href: '/keamanan', label: t('Keamanan akun', 'Account security'), icon: 'lock' },
    { href: '/cadangan', label: t('Cadangan & admin', 'Backup & admin'), icon: 'download' },
    { href: '/impor', label: t('Impor', 'Import'), icon: 'document' },
    { href: '/ekspor', label: t('Ekspor', 'Export'), icon: 'download' },
    { href: '/aktivitas', label: t('Aktivitas', 'Activity'), icon: 'clock' },
    { href: '/pengaturan', label: t('Pengaturan', 'Settings'), icon: 'settings' },
    { href: '/lainnya', label: t('Lainnya', 'More'), icon: 'menu' }
  ]);

  function isActive(href: string): boolean {
    const [p, q] = href.split('?');
    const pathname = page.url.pathname.slice(base.length) || '/';
    if (q) {
      if (pathname !== p) return false;
      const want = new URLSearchParams(q);
      for (const [k, v] of want) if (page.url.searchParams.get(k) !== v) return false;
      return true;
    }
    if (p === '/riwayat') {
      const tab = page.url.searchParams.get('tab');
      if (tab === 'statistik' || tab === 'kalender') return false;
    }
    if (p === '/') return pathname === '/';
    return pathname === p || pathname.startsWith(p + '/');
  }

  const TITLES: Record<string, [string, string]> = {
    '/': ['Beranda', 'Home'],
    '/akun': ['Dompet', 'Wallets'],
    '/riwayat': ['Transaksi', 'Transactions'],
    '/anggaran': ['Anggaran', 'Budgets'],
    '/lainnya': ['Lainnya', 'More'],
    '/aktivitas': ['Aktivitas', 'Activity'],
    '/cari': ['Cari', 'Search'],
    '/kekayaan': ['Kekayaan', 'Net Worth'],
    '/aset': ['Aset & Investasi', 'Assets & Investments'],
    '/ruang': ['Ruang & anggota', 'Spaces & members'],
    '/profil': ['Profil', 'Profile'],
    '/preferensi': ['Preferensi', 'Preferences'],
    '/pengingat': ['Pengingat', 'Reminders'],
    '/keamanan': ['Keamanan akun', 'Account security'],
    '/cadangan': ['Cadangan & admin', 'Backup & admin'],
    '/impor': ['Impor data', 'Import data'],
    '/share': ['Bagikan ke Bendahara', 'Share to Bendahara'],
    '/tagihan': ['Rutin', 'Recurring'],
    '/tujuan': ['Target', 'Goals'],
    '/pinjaman': ['Utang dan piutang', 'Debts & Loans'],
    '/ekspor': ['Ekspor', 'Export'],
    '/pengaturan': ['Pengaturan', 'Settings'],
    '/kategori': ['Kategori', 'Categories'],
    '/tag': ['Tag', 'Tags'],
    '/konflik': ['Konflik', 'Conflicts'],
    '/jadwal': ['Jadwal', 'Schedule'],
    '/jurnal': ['Jurnal', 'Journal'],
    '/info': ['Info', 'Info'],
    '/simulasi': ['Simulasi', 'Simulation'],
    '/keluarga': ['Keluarga', 'Family'],
    '/konfirmasi': ['Konfirmasi', 'Confirmations'],
    '/persetujuan': ['Persetujuan', 'Approvals'],
    '/tim': ['Tim', 'Team'],
    '/prive': ['Prive', 'Owner Draws'],
    '/laba-rugi': ['Laba-Rugi', 'Profit & Loss']
  };
  function titleText(key: string): string | null {
    const p = TITLES[key];
    return p ? t(p[0], p[1]) : null;
  }
  const currentTitle = $derived.by(() => {
    if (ui.header?.title) return ui.header.title;
    if (TITLES[path]) return titleText(path);
    for (const key of Object.keys(TITLES)) {
      if (key !== '/' && path.startsWith(key + '/')) return titleText(key);
    }
    return 'Bendahara';
  });

  async function logout() {
    if (loggingOut) return;
    loggingOut = true;
    try { await purgeAllOfflineData('logout'); } catch { /* ignore */ }
    await bootLogout();
  }

  // The period picker moved into page content, so the top bar is title + sync only.
  const statistikTab = $derived(path === '/riwayat' && page.url.searchParams.get('tab') === 'statistik');
  const monthSwipe = $derived((path === '/' || path === '/riwayat' || path === '/anggaran' || /^\/akun\/[^/]+$/.test(path)) && !statistikTab);
  const vt = typeof document !== 'undefined' && typeof document.startViewTransition === 'function';
  const routeKey = $derived(path);

  onMount(() => {
    langState.init();
    prefs.init();
    reduced.start();
    session.startClock();
    ui.online = navigator.onLine;
    const on = () => (ui.online = true);
    const off = () => (ui.online = false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    const vv = window.visualViewport;
    const kb = () => {
      if (vv) ui.keyboardOpen = vv.height < window.innerHeight * 0.75;
    };
    vv?.addEventListener('resize', kb);
    // PWA shortcut: ?tambah=1 opens the add sheet
    if (page.url.searchParams.get('tambah') === '1') {
      const u = new URL(page.url);
      u.searchParams.delete('tambah');
      void goto(u.pathname + u.search, { replaceState: true }).then(() => ui.openAdd()).catch(() => {});
    }
    const skelTimer = setTimeout(() => (showSkel = true), 120);
    return () => {
      clearTimeout(skelTimer);
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      vv?.removeEventListener('resize', kb);
    };
  });

  // Boot once the app leaves the login screen (a hard reload after login also lands here).
  $effect(() => {
    if (isLogin || bootRequested) return;
    bootRequested = true;
    void startApp();
  });

  // Offline layer: wipe cached v3 data/outbox whenever there is no authenticated session (login
  // screen, explicit logout, expired session, or bd:local-wipe), and resume queued work once a
  // session is ready (also covers after a space switch, which reloads the app).
  let unauthPurged = false;
  $effect(() => {
    const authed = !!session.me && boot.status !== 'anonymous' && !isLogin;
    if (authed) {
      unauthPurged = false;
      if (boot.status === 'ready') resumeOfflineSync();
    } else if ((isLogin || boot.status === 'anonymous') && !unauthPurged) {
      unauthPurged = true;
      void purgeAllOfflineData('unauthenticated');
    }
  });

  // Interface language follows the ledger's L:language once loaded (localStorage is the first-paint
  // value). Switching in Preferensi updates langState immediately and then saves; this effect only
  // applies a changed/loaded ledger value and never writes back, so it cannot loop or revert typing.
  $effect(() => {
    if (boot.status !== 'ready' || !ledger.ready || !ledger.setupDone) return;
    const space = session.ledgerId;
    if (!space) return;
    const row = ledger.get('settings', 'L:language');
    if (!row) return;
    const raw = ledger.setting<string>('language');
    const value: 'id' | 'en' | null = raw === 'en' ? 'en' : raw === 'id' ? 'id' : null;
    if (!value) return;
    if (syncedLangSpace === space && syncedLangValue === value) return;
    syncedLangSpace = space;
    syncedLangValue = value;
    untrack(() => {
      if (langState.lang !== value) langState.setLang(value);
    });
  });

  // Shared v3 wealth totals (fixed assets + investments) for the active space. Loads cached totals
  // synchronously before paint and refreshes once per space/unlock; space changes reset the store.
  $effect.pre(() => {
    if (boot.status !== 'ready' || !ledger.ready || lockMode) return;
    const spaceId = session.ledgerId;
    if (!spaceId) return;
    untrack(() => {
      void wealth.ensure(spaceId, { force: true });
    });
  });

  // Setup gate
  $effect(() => {
    if (isLogin) return;
    if (boot.status !== 'ready' || !ledger.ready || !session.me) return;
    if (!ledger.setupDone && !isSetup) void goto(base + '/setup', { replaceState: true }).catch(() => {});
    else if (ledger.setupDone && isSetup && !page.url.searchParams.has('ulang')) void goto(base + '/', { replaceState: true }).catch(() => {});
    else if (ledger.setupDone && !isSetup) {
      const target = onboardingRedirect(base);
      if (target) void goto(target, { replaceState: true }).catch(() => {});
    }
  });

  afterNavigate((nav) => {
    ui.navCount++;
    if (!nav.from?.url || !nav.to?.url) return;
    const fromPath = nav.from.url.pathname.slice(base.length) || '/';
    const target = nav.to.url.pathname.slice(base.length) || '/';
    if (fromPath === target) return;
    if (!WEALTH_ROUTES.has(target)) return;
    if (boot.status !== 'ready' || !ledger.ready) return;
    const spaceId = session.ledgerId;
    if (!spaceId) return;
    void wealth.refresh(spaceId);
  });

  onNavigate((nav) => {
    if (!nav.from?.url || !nav.to?.url) return;
    const from = nav.from.url.pathname.slice(base.length) || '/';
    const to = nav.to.url.pathname.slice(base.length) || '/';
    let dir = navDirection(from, to, nav.type === 'popstate');
    if (from === to) {
      const mf = nav.from.url.searchParams.get('m');
      const mt = nav.to.url.searchParams.get('m');
      dir = mf !== mt ? ui.monthDir : 'none';
    }
    ui.navDir = dir;
    document.documentElement.dataset.navDir = dir;
    if (!vt) return;
    return new Promise<void>((resolve) => {
      try {
        const t = document.startViewTransition!(async () => {
          resolve();
          // A redirect racing this navigation aborts it; that is expected, not an error.
          try {
            await nav.complete;
          } catch {
            /* navigation aborted */
          }
        });
        t.finished.catch(() => {});
        t.ready.catch(() => {});
      } catch {
        resolve();
      }
    });
  });

  $effect(() => {
    if (isLogin || AddSheetComp) return;
    if (ui.addSheet.open) {
      loadAddSheet();
      return;
    }
    if (boot.status !== 'ready' || !session.me) return;
    if (typeof window === 'undefined') return;
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(() => loadAddSheet(), { timeout: 1500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(loadAddSheet, 250);
    return () => clearTimeout(id);
  });

  function routeIn(node: Element) {
    if (isReduced() || ui.navDir === 'none') return { duration: isReduced() ? 120 : 180, css: (t: number) => 'opacity:' + t };
    const x = ui.navDir === 'forward' ? 24 : -24;
    return fly(node, { x, duration: 260, easing: cubicOut });
  }
  function routeOut(node: Element) {
    const el = node as HTMLElement;
    const r = el.getBoundingClientRect();
    el.style.position = 'absolute';
    el.style.width = r.width + 'px';
    el.style.left = el.offsetLeft + 'px';
    el.style.top = el.offsetTop + 'px';
    el.style.pointerEvents = 'none';
    if (isReduced() || ui.navDir === 'none') return { duration: isReduced() ? 120 : 180, css: (t: number) => 'opacity:' + t };
    const x = ui.navDir === 'forward' ? -12 : 12;
    return { duration: 200, easing: cubicOut, css: (t: number) => 'opacity:' + t + ';transform:translateX(' + (1 - t) * x + 'px)' };
  }

  function goMonth(dir: 'left' | 'right') {
    ui.setMonth(dir === 'left' ? ui.nextMonth : ui.prevMonth);
  }

  function goBack() {
    const parent = ui.header?.back;
    if (ui.navCount > 1 && history.length > 1) history.back();
    else void goto(base + (parent ?? '/'));
  }
</script>

<svelte:head><title>{isLogin ? t('Masuk — Bendahara', 'Sign in — Bendahara') : currentTitle + ' — Bendahara'}</title></svelte:head>

<a class="bd-skip-link" href="#main">{t('Ke konten utama', 'Skip to content')}</a>

{#if isLogin}
  {@render children()}
  <ToastRegion />
{:else if lockMode}
  <PinLock
    mode={lockMode}
    spaceId={session.me?.ledger.id ?? ''}
    spaceName={activeSpace?.name ?? session.me?.ledger.name ?? ''}
  />
  <ToastRegion />
{:else}
  <div class="bd-shell {bare ? 'bd-shell--bare' : ''}">
    {#if !isSetup}
      <aside class="bd-sidebar" aria-label={t('Navigasi samping', 'Side navigation')}>
        <a class="bd-brand" href="{base}/">
          <span class="bd-brand__glyph"><Icon name="wallet" /></span>
          <span class="bd-brand__name">Bendahara</span>
        </a>

        {#if spaces.length}
          <details class="bd-space" style="margin-top:var(--space-4)">
            <summary class="bd-space__btn">
              <span class="bd-space__mode">{modeLabel(mode)}</span>
              <span class="bd-space__name">{activeSpace?.name ?? t('Ruang', 'Space')}</span>
              <Icon name="chevron-down" size="sm" />
            </summary>
            <div class="bd-space__menu">
              {#each spaces as sp (sp.id)}
                <button
                  type="button"
                  class="bd-space__opt"
                  aria-current={sp.id === activeSpaceId ? 'true' : undefined}
                  onclick={() => { if (sp.id !== activeSpaceId) bootSwitchSpace(sp.id); }}
                >
                  <span>{sp.name}</span>
                  <span class="bd-space__tag">{modeLabel(sp.mode)}</span>
                </button>
              {/each}
              <a class="bd-space__opt bd-space__manage" href="{base}/ruang">
                <span>{t('Kelola ruang & anggota', 'Manage spaces & members')}</span>
                <span class="bd-space__tag">+</span>
              </a>
            </div>
          </details>
        {/if}

        <div class="bd-rail">
          <div class="bd-rail-balance">
            <span class="bd-rail-balance__label">{t('Saldo tercatat', 'Recorded balance')}</span>
            <span class="bd-rail-balance__value bd-num">{ledger.ready ? formatMoney(balance, baseCurrency) : '—'}</span>
            <span class="bd-rail-balance__meta">{t('Kas, bank, dan dompet', 'Cash, bank, and wallets')} · {modeLabel(mode)}</span>
          </div>

          <div class="bd-rail-actions">
            <button type="button" class="bd-rail-btn bd-rail-btn--primary" onclick={() => ui.openAdd()}>
              <Icon name="plus" size="sm" /> {t('Catat', 'Record')}
            </button>
            <button type="button" class="bd-rail-btn bd-rail-btn--ghost" onclick={() => ui.openAdd({ kind: 'transfer' })} aria-label={t('Transfer', 'Transfer')}>
              <Icon name="arrow-right-left" size="sm" /> {t('Transfer', 'Transfer')}
            </button>
          </div>

          <nav class="bd-rail-nav" aria-label={t('Navigasi utama', 'Main navigation')}>
            {#each primaryNav as it (it.href)}
              <a class="bd-rail-link" href={base + it.href} aria-current={isActive(it.href) ? 'page' : undefined}>
                <Icon name={it.icon} /><span class="bd-rail-link__label">{it.label}</span>
              </a>
            {/each}
          </nav>

          {#if modeNav.length}
            <div class="bd-rail-group">
              <div class="bd-rail-group__title">{mode === 'couple' ? t('Ruang pasangan', 'Couple space') : t('Ruang bisnis', 'Business space')}</div>
              <nav class="bd-rail-nav" aria-label={mode === 'couple' ? t('Menu pasangan', 'Couple menu') : t('Menu bisnis', 'Business menu')}>
                {#each modeNav as it (it.href)}
                  <a class="bd-rail-link" href={base + it.href} aria-current={isActive(it.href) ? 'page' : undefined}>
                    <Icon name={it.icon} /><span class="bd-rail-link__label">{it.label}</span>
                  </a>
                {/each}
              </nav>
            </div>
          {/if}

          <div class="bd-rail-group">
            <div class="bd-rail-group__title">{t('Lainnya', 'More')}</div>
            <nav class="bd-rail-nav" aria-label={t('Menu lainnya', 'More menu')}>
              {#each lowerNav as it (it.href)}
                <a class="bd-rail-link" href={base + it.href} aria-current={isActive(it.href) ? 'page' : undefined}>
                  <Icon name={it.icon} /><span class="bd-rail-link__label">{it.label}</span>
                </a>
              {/each}
            </nav>
          </div>
        </div>

        <div class="bd-rail-foot">
          <div class="bd-rail-user">
            <span class="bd-rail-avatar" aria-hidden="true">{memberInitial}</span>
            <span class="bd-rail-user__body">
              <span class="bd-rail-user__name">{memberName}</span>
              <span class="bd-rail-user__meta"><span class="bd-dot bd-dot--{syncStatus.state}"></span>{syncLabel}</span>
            </span>
            <button type="button" class="bd-rail-logout" aria-label={t('Keluar', 'Sign out')} title={t('Keluar', 'Sign out')} onclick={logout} disabled={loggingOut}>
              <Icon name="arrow-right" />
            </button>
          </div>
        </div>
      </aside>
    {/if}

    <div class="bd-shell__main">
      {#if !isSetup}
        <TickerStrip />
        <header class="bd-topbar">
          {#if ui.header?.back}
            <IconButton icon="arrow-left" label={t('Kembali', 'Back')} onclick={goBack} />
          {/if}
          <h1 class="bd-topbar__title">{currentTitle}</h1>
          <div class="bd-topbar__actions">
            {@render ui.header?.actions?.()}
            <SyncIndicator />
          </div>
        </header>

        <header class="bd-header" use:hswipe={{ onSwipe: goMonth, disabled: !monthSwipe }}>
          <div class="bd-header__inner">
            {#if ui.header}
              <IconButton icon="arrow-left" label={t('Kembali', 'Back')} onclick={goBack} />
              <h1 class="bd-header__title">{ui.header.title}</h1>
              <div class="bd-header__actions">{@render ui.header.actions?.()}</div>
            {:else}
              <a class="bd-mhead__brand" href="{base}/">
                {#key path}<Mark size={24} />{/key}
                <span>{titleText(path) ?? 'Bendahara'}</span>
              </a>
            {/if}
            <SyncIndicator />
          </div>
        </header>
      {/if}

      <OfflineBar />

      <main id="main" tabindex="-1" class="bd-main {isSetup ? 'bd-main--no-tabbar' : ''}">
        <ShellBanners />
        <!-- Boundary: a crash in a page keeps the shell alive instead of a blank screen. -->
        <svelte:boundary>
          {#if bootStatus === 'need-online'}
            <EmptyState
              icon="cloud-off"
              title={t('Koneksi diperlukan saat pertama kali membuka aplikasi', 'Connection needed for first use')}
              body={t('Periksa koneksi internet. Jika Bendahara memerlukan Tailscale, aktifkan Tailscale. Lalu pilih “Coba lagi”.', 'Check your internet connection. If Bendahara requires Tailscale, turn it on. Then select “Try again”.')}
              actionLabel={t('Coba lagi', 'Try again')}
              onaction={() => retryBoot()}
            />
          {:else if bootStatus === 'loading' || bootStatus === 'anonymous'}
            {#if showSkel}
              <div aria-hidden="true">
                <Skeleton variant="title" /><Skeleton variant="block" /><Skeleton variant="text" /><Skeleton variant="text" />
              </div>
            {/if}
          {:else if vt}
            {@render children()}
          {:else}
            {#key routeKey}
              <div class="bd-route" in:routeIn out:routeOut>{@render children()}</div>
            {/key}
          {/if}
          {#snippet failed(_error, _reset)}
            <div class="bd-crash" data-testid="app-error" role="alert">
              <h2 class="bd-crash__title">{t('Terjadi kesalahan tak terduga', 'An unexpected error occurred')}</h2>
              <p class="bd-crash__body">{t('Isian terakhir tersimpan sebagai draf. Muat ulang halaman untuk melanjutkan.', 'Your recent input was saved as a draft. Reload to continue.')}</p>
              <div class="bd-row" style="gap:var(--space-2);flex-wrap:wrap">
                <Button variant="primary" onclick={() => location.reload()}>{t('Muat ulang', 'Reload')}</Button>
                <Button variant="ghost" onclick={() => void goto(base + '/')}>{t('Kembali ke Beranda', 'Back to Home')}</Button>
              </div>
            </div>
          {/snippet}
        </svelte:boundary>
      </main>
    </div>

    {#if !isSetup}<TabBar />{/if}
  </div>

  {#if AddSheetComp}
    <AddSheetComp />
  {/if}
  <AutoBudgetWatcher />
  <ToastRegion />
{/if}

<style>
  :global(.bd-banner) {
    margin-bottom: var(--space-4);
    max-width: 1180px;
    margin-left: auto;
    margin-right: auto;
  }
  .bd-crash {
    margin: var(--space-6) auto;
    max-width: var(--bd-column-max);
    padding: var(--space-5);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    background: var(--color-surface);
    border: var(--border-width) solid var(--color-border);
    border-radius: var(--radius-md);
  }
  .bd-crash__title {
    margin: 0;
    font-size: var(--text-h5-size);
    font-weight: 600;
    color: var(--color-text);
  }
  .bd-crash__body {
    margin: 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
  }
</style>
