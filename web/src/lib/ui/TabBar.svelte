<script lang="ts">
  import { page } from '$app/state';
  import { base } from '$app/paths';
  import Icon from './Icon.svelte';
  import { ui } from '$lib/stores/ui.svelte';
  import { haptic } from '$lib/motion/haptics';
  import { repeatLast } from '$lib/actions/tx';
  import { t } from '$lib/i18n/lang.svelte';

  const items = $derived([
    { href: '/', label: t('Beranda', 'Home'), icon: 'home' },
    { href: '/akun', label: t('Dompet', 'Wallets'), icon: 'wallet' },
    { href: '/anggaran', label: t('Anggaran', 'Budgets'), icon: 'chart-bar' },
    { href: '/lainnya', label: t('Lainnya', 'More'), icon: 'menu' },
  ]);
  const path = $derived(page.url.pathname.slice(base.length) || '/');
  function current(href: string) {
    return href === '/' ? path === '/' : path === href || path.startsWith(href + '/');
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  let longPressed = false;
  function down() {
    longPressed = false;
    timer = setTimeout(() => {
      longPressed = true;
      haptic('tick');
      repeatLast();
    }, 500);
  }
  function up() {
    if (timer) clearTimeout(timer);
    timer = null;
  }
  function click() {
    if (longPressed) {
      longPressed = false;
      return;
    }
    haptic('tick');
    ui.openAdd();
  }
</script>

<nav class="bd-tabbar {ui.keyboardOpen ? 'bd-tabbar--hidden' : ''}" aria-label={t('Navigasi utama', 'Main navigation')}>
  <div class="bd-tabbar__inner">
    {#each items.slice(0, 2) as it (it.href)}
      <a class="bd-navtab" href={base + (it.href === '/' ? '/' : it.href)} aria-current={current(it.href) ? 'page' : undefined}>
        <Icon name={it.icon} /><span>{it.label}</span>
      </a>
    {/each}
    <button
      type="button" class="bd-btn bd-btn--primary bd-btn--icon bd-add" aria-label={t('Tambah transaksi', 'Add transaction')} data-testid="add-button"
      onpointerdown={down} onpointerup={up} onpointerleave={up} onpointercancel={up} onclick={click} oncontextmenu={(e) => e.preventDefault()}
    ><Icon name="plus" size={26} /></button>
    {#each items.slice(2) as it (it.href)}
      <a class="bd-navtab" href={base + it.href} aria-current={current(it.href) ? 'page' : undefined}>
        <Icon name={it.icon} /><span>{it.label}</span>
      </a>
    {/each}
  </div>
</nav>
