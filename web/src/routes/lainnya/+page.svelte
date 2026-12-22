<script lang="ts">
  import { pageTitle } from '$lib/i18n/strings';
  import { base } from '$app/paths';
  import ListItem from '$lib/ui/ListItem.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import PullToRefresh from '$lib/ui/PullToRefresh.svelte';
  import { syncStatus } from '$lib/sync/status.svelte';
  import { sync } from '$lib/sync/engine';
  import { relativeTime } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  const items = $derived([
    { href: '/anggaran', icon: 'checklist', title: t('Anggaran', 'Budgets'), colour: 'cat-3' },
    { href: '/tagihan', icon: 'calendar', title: t('Tagihan rutin', 'Recurring bills'), colour: 'cat-4' },
    { href: '/pinjaman', icon: 'hand-coins', title: t('Pinjaman', 'Loans'), colour: 'cat-6' },
    { href: '/tujuan', icon: 'target', title: t('Target tabungan', 'Savings goals'), colour: 'cat-2' },
    { href: '/kekayaan', icon: 'trending-up', title: t('Kekayaan bersih', 'Net worth'), colour: 'cat-7' },
    { href: '/kategori', icon: 'tag', title: t('Kategori', 'Categories'), colour: 'cat-1' },
    { href: '/tag', icon: 'tag', title: t('Tag', 'Tags'), colour: 'cat-5' },
    { href: '/ekspor', icon: 'download', title: t('Ekspor & cadangan', 'Export & backup'), colour: 'cat-9' },
    { href: '/aktivitas', icon: 'clock', title: t('Aktivitas', 'Activity'), colour: 'cat-0' }
  ]);
</script>

<svelte:head><title>{pageTitle(t('Lainnya', 'More'))}</title></svelte:head>

<PullToRefresh onrefresh={() => sync.runNow()}>
  <div class="bd-page">
    <div class="bd-card" data-testid="more-list">
      {#each items as it (it.href)}
        <ListItem href={base + it.href} icon={it.icon} colour={it.colour} title={it.title} />
      {/each}
      {#if syncStatus.conflicts > 0}
        <ListItem href={base + '/konflik'} icon="warning" colour="cat-4" title={t('Konflik', 'Conflicts')}>
          {#snippet trailing()}<Badge tone="warning">{syncStatus.conflicts}</Badge>{/snippet}
        </ListItem>
      {/if}
      <ListItem href={base + '/pengaturan'} icon="settings" colour="cat-0" title={t('Pengaturan', 'Settings')} />
    </div>
    <p class="bd-caption" style="text-align:center" data-testid="sync-footer">
      {syncStatus.state === 'offline' ? t('Tidak terhubung', 'Offline') : syncStatus.lastOkAt ? t('Terakhir disinkronkan ', 'Synced ') + relativeTime(syncStatus.lastOkAt) : t('Belum disinkronkan', 'Not synced')} · {syncStatus.queued} {t('tertunda', 'queued')}
    </p>
  </div>
</PullToRefresh>
