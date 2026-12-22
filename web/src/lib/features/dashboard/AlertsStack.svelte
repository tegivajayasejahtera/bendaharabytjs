<script lang="ts">
  import { base } from '$app/paths';
  import Alert from '$lib/ui/Alert.svelte';
  import Button from '$lib/ui/Button.svelte';
  import PayCardSheet from '$lib/features/cards/PayCardSheet.svelte';
  import { dueList, budgetSummary } from '$lib/stores/selectors';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { syncStatus } from '$lib/sync/status.svelte';
  import { formatDate, formatMoney } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';
  import { addDays } from '$domain/date.js';
  import {
    readDismissed, dismissKey, cardDueKey, budgetOverKey, CONFLICTS_KEY, STALE_KEY
  } from '$lib/ui/dismiss';

  let payId = $state('');
  let payOpen = $state(false);

  // Each alert carries its own X. Dismissals last until the household day rolls over, so a bill
  // alert returns tomorrow while the card is still unpaid (a paid one has nothing left to show).
  let day = $state(session.today);
  let dismissed = $state<string[]>([]);
  $effect(() => {
    const d = session.today;
    if (d !== day) day = d;
    dismissed = readDismissed(d); // also runs on mount: localStorage is client-only
  });
  const hidden = (key: string) => dismissed.includes(key);
  const hide = (key: string) => (dismissed = dismissKey(session.today, key));

  const cards = $derived(dueList(session.today, 7).filter((d) => d.type === 'card' && d.date <= addDays(session.today, 7)));
  const over = $derived(budgetSummary(session.currentMonth).items.filter((i) => i.status === 'over').slice(0, 2));
  const staleDays = $derived(syncStatus.lastOkAt ? Math.floor((Date.now() - new Date(syncStatus.lastOkAt).getTime()) / 86400000) : 0);
  const other = $derived(ledger.members.find((m) => m.id !== session.memberId)?.display_name ?? t('pasangan', 'partner'));
  const me = $derived(ledger.members.find((m) => m.id === session.memberId)?.display_name ?? t('kamu', 'You'));
</script>

<div class="as" aria-label={t('Pemberitahuan', 'Notifications')}>
  {#each cards as c (c.ref_id)}
    {@const key = cardDueKey(c.ref_id, c.date)}
    {#if !hidden(key)}
      <div data-testid="alert-{key}">
        <Alert tone="warning" onclose={() => hide(key)}>
          {c.title} {t('jatuh tempo', 'due')} {formatDate(c.date, { short: true })} · {formatMoney(c.amount, c.currency)}
          {#snippet action()}<Button size="sm" onclick={() => { payId = c.ref_id; payOpen = true; }}>{t('Bayar tagihan', 'Pay bill')}</Button>{/snippet}
        </Alert>
      </div>
    {/if}
  {/each}
  {#if syncStatus.conflicts > 0 && !hidden(CONFLICTS_KEY)}
    <div data-testid="alert-{CONFLICTS_KEY}">
      <Alert tone="warning" onclose={() => hide(CONFLICTS_KEY)}>
        {t(`Periksa ${syncStatus.conflicts} konflik`, `${syncStatus.conflicts} ${syncStatus.conflicts === 1 ? 'conflict needs review' : 'conflicts need review'}`)}
        {#snippet action()}<Button size="sm" href="{base}/konflik">{t('Lihat konflik', 'View')}</Button>{/snippet}
      </Alert>
    </div>
  {/if}
  {#if staleDays >= 7 && !hidden(STALE_KEY)}
    <div data-testid="alert-{STALE_KEY}">
      <Alert tone={staleDays >= 30 ? 'error' : 'warning'} onclose={() => hide(STALE_KEY)}>
        {t(`Bendahara belum disinkronkan selama ${staleDays} hari. Sambungkan ke server agar catatan ${other} dan ${me} ikut tersinkron. Aktifkan Tailscale jika diperlukan.`, `Not synced for ${staleDays} days. Connect to the server to sync records from ${other}/${me}. Turn on Tailscale if required.`)}
      </Alert>
    </div>
  {/if}
  {#each over as o (o.category_id)}
    {@const key = budgetOverKey(o.category_id, session.currentMonth)}
    {#if !hidden(key)}
      <div data-testid="alert-{key}">
        <Alert tone="error" onclose={() => hide(key)}>
          {ledger.category(o.category_id)?.name ?? t('Kategori', 'Category')} {t('melewati batas anggaran bulan ini.', 'has exceeded this month’s budget limit.')}
          {#snippet action()}<Button size="sm" href="{base}/anggaran">{t('Lihat anggaran', 'View budget')}</Button>{/snippet}
        </Alert>
      </div>
    {/if}
  {/each}
</div>
<PayCardSheet accountId={payId} bind:open={payOpen} />

<style>
  .as {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .as:empty {
    display: none;
  }
</style>
