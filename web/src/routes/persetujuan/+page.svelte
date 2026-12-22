<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { pageTitle } from '$lib/i18n/strings';
  import { session } from '$lib/stores/session.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Sheet from '$lib/ui/Sheet.svelte';
  import Textarea from '$lib/ui/Textarea.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import { getApprovals, approveTx, rejectTx, type ApprovalItem } from '$lib/features/v3-modes/api';
  import { baseCur, money, errorText, initialsOf, shortDate, relDate, isOwnerNow, formatDateTimeShort } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  let items = $state<ApprovalItem[]>([]);
  let loading = $state(true);
  let loadError = $state('');
  let busyId = $state('');

  const cur = $derived(baseCur());
  const today = $derived(session.today);
  const owner = $derived(isOwnerNow());
  const pending = $derived(items.filter((i) => i.approval_status !== 'rejected'));
  const rejected = $derived(items.filter((i) => i.approval_status === 'rejected'));
  const approvalOn = $derived(!!session.me?.ledger.approval_required);
  const approvalThreshold = $derived(Number(session.me?.ledger.approval_threshold ?? 0));

  async function load() {
    loading = true;
    loadError = '';
    try {
      items = await getApprovals();
    } catch (e) {
      loadError = errorText(e, t('Daftar persetujuan tidak dapat dimuat.', 'Approval list could not be loaded.'));
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void load();
  });

  function memberName(it: ApprovalItem): string {
    return it.member_name || ledger.member(it.member_id)?.display_name || t('Anggota', 'Member');
  }

  function amountOf(it: ApprovalItem): number {
    return it.base_amount ?? it.amount ?? 0;
  }

  function kindLabel(kind?: string): string {
    if (kind === 'income') return t('Pemasukan', 'Income');
    if (kind === 'expense') return t('Pengeluaran', 'Expense');
    return t('Transaksi', 'Transaction');
  }

  async function approve(it: ApprovalItem) {
    if (busyId) return;
    busyId = it.id;
    try {
      await approveTx(it.id);
      items = items.filter((i) => i.id !== it.id);
      toast(t('Transaksi disetujui.', 'Transaction approved.'), { tone: 'success' });
    } catch (e) {
      toast(errorText(e, t('Transaksi tidak dapat disetujui.', 'Transaction could not be approved.')), { tone: 'error' });
    } finally {
      busyId = '';
    }
  }

  // ----------------------------------------------------------- reject

  let rejectOpen = $state(false);
  let rejecting = $state<ApprovalItem | null>(null);
  let reason = $state('');
  let rejectError = $state('');
  let savingReject = $state(false);

  function openReject(it: ApprovalItem) {
    if (busyId) return;
    rejecting = it;
    reason = '';
    rejectError = '';
    rejectOpen = true;
  }

  async function submitReject() {
    if (savingReject || !rejecting) return;
    const clean = reason.trim();
    if (!clean) {
      rejectError = t('Tulis alasan penolakan.', 'Rejection reason is required.');
      return;
    }
    if (clean.length > 300) {
      rejectError = t('Alasan maksimal 300 karakter.', 'Reason is at most 300 characters.');
      return;
    }
    savingReject = true;
    rejectError = '';
    const target = rejecting;
    try {
      await rejectTx(target.id, clean);
      items = items.map((i) =>
        i.id === target.id ? { ...i, approval_status: 'rejected' as const, rejection_reason: clean, approved_at: new Date().toISOString() } : i
      );
      rejectOpen = false;
      toast(t('Transaksi ditolak.', 'Transaction rejected.'), { tone: 'success' });
    } catch (e) {
      rejectError = errorText(e, t('Transaksi tidak dapat ditolak.', 'Transaction could not be rejected.'));
    } finally {
      savingReject = false;
    }
  }
</script>

<svelte:head><title>{pageTitle(t('Persetujuan', 'Approvals'))}</title></svelte:head>

<div class="bd-page v3-page">
  <ModeState loading={loading} error={loadError} onretry={load} label={t('Memuat transaksi yang menunggu persetujuan…', 'Loading transactions waiting for approval…')} />

  {#if !loading && !loadError}
    <section class="v3-card {approvalOn ? 'v3-card--accent' : ''}" aria-label={t('Aturan persetujuan', 'Approval rules')}>
      <div class="v3-row" style="flex-wrap:nowrap;align-items:flex-start">
        <Icon name={approvalOn ? 'shield' : 'info'} />
        <div class="v3-li__body">
          <span class="v3-li__title">{approvalOn ? t('Persetujuan Owner aktif', 'Owner approval is active') : t('Persetujuan Owner tidak diperlukan', 'Automatic approval is off')}</span>
          <p class="v3-hint">
            {#if approvalOn}
              {t(approvalThreshold > 0 ? 'Transaksi anggota senilai ' : 'Semua transaksi anggota', 'Member transactions with amounts ')}{approvalThreshold > 0 ? t(money(approvalThreshold, cur) + ' atau lebih', 'from ' + money(approvalThreshold, cur)) : t('', 'of any amount')}{t(' menunggu persetujuan Owner. Saldo dan laporan menghitungnya setelah disetujui.', ' wait for Owner approval before counting toward balances and reports.')}
            {:else}
              {t('Semua transaksi anggota langsung tercatat tanpa persetujuan Owner.', 'All transactions recorded by members count immediately without waiting for Owner approval.')}
            {/if}
          </p>
          <div class="v3-actions">
            <Button variant="ghost" size="sm" icon="settings" href={base + '/ruang'}>{t('Atur di Ruang & anggota', 'Set up in Space & members')}</Button>
          </div>
        </div>
      </div>
    </section>

    {#if !owner}
      <Alert tone="info" title={t('Hanya Owner yang dapat menyetujui', 'Only the Owner can approve')}>
        {t('Di halaman ini, kamu tetap bisa melihat transaksi yang menunggu persetujuan atau sudah ditolak.', 'You can still monitor transactions waiting for approval or rejected on this page.')}
      </Alert>
    {:else}
      <p class="v3-hint">{t('Setujui atau tolak transaksi anggota. Jika menolak, tulis alasan yang jelas. Kamu tidak bisa menyetujui transaksi sendiri.', 'Approve member transactions or reject them with a clear reason. You cannot approve your own transactions.')}</p>
    {/if}

    {#if items.length === 0}
      <EmptyState
        icon="checklist"
        title={t('Tidak ada yang menunggu', 'Nothing is waiting')}
        body={t('Belum ada transaksi yang menunggu persetujuan atau ditolak.', 'No transactions are waiting for approval or have been rejected yet.')}
      />
    {:else}
      <section aria-label={t('Menunggu persetujuan', 'Waiting for approval')}>
        <div class="v3-sechead" style="margin-bottom:var(--space-3)">
          <h2 class="v3-sectitle">{t('Menunggu persetujuan', 'Waiting for approval')}</h2>
          <Badge tone={pending.length ? 'warning' : 'neutral'}>{t(pending.length + ' transaksi', pending.length + ' transactions')}</Badge>
        </div>
        {#if pending.length === 0}
          <div class="v3-quiet">{t('Tidak ada transaksi yang menunggu persetujuan.', 'No transactions are waiting for approval.')}</div>
        {:else}
          <div class="v3-grid">
            {#each pending as it (it.id)}
              {@const busy = busyId === it.id}
              <article class="v3-card">
                <div class="v3-sechead">
                  <div class="v3-row" style="flex-wrap:nowrap;min-width:0">
                    <span class="v3-avatar" aria-hidden="true">{initialsOf(memberName(it))}</span>
                    <div style="min-width:0">
                      <span class="v3-li__title">{memberName(it)}</span>
                      <span class="v3-note">{relDate(it.date, today)} · {shortDate(it.date)}</span>
                    </div>
                  </div>
                  <span class="v3-amount" style="font-size:var(--text-h5-size)">{money(amountOf(it), cur)}</span>
                </div>

                <div class="v3-row">
                  <Badge tone={it.kind === 'income' ? 'success' : 'neutral'}>{kindLabel(it.kind)}</Badge>
                  {#if it.category_name}
                    <Badge tone="neutral"><Icon name="tag" size="sm" /> {it.category_name}</Badge>
                  {/if}
                  {#if it.account_name}
                    <Badge tone="neutral"><Icon name="wallet" size="sm" /> {it.account_name}</Badge>
                  {/if}
                </div>

                {#if it.note}
                  <p class="v3-hint" style="color:var(--color-text)">{it.note}</p>
                {/if}

                {#if owner}
                  <div class="v3-actions">
                    <Button variant="primary" icon="check" loading={busy} disabled={!!busyId} onclick={() => approve(it)}>{t('Setujui', 'Approve')}</Button>
                    <Button variant="secondary" icon="close" disabled={!!busyId} onclick={() => openReject(it)}>{t('Tolak', 'Reject')}</Button>
                  </div>
                {:else}
                  <Badge tone="warning">{t('Menunggu Owner', 'Waiting for Owner')}</Badge>
                {/if}
              </article>
            {/each}
          </div>
        {/if}
      </section>

      {#if rejected.length}
        <section aria-label={t('Transaksi ditolak', 'Rejected transactions')}>
          <div class="v3-sechead" style="margin-bottom:var(--space-3)">
            <h2 class="v3-sectitle">{t('Ditolak', 'Rejected')}</h2>
            <Badge tone="error">{t(rejected.length + ' transaksi', rejected.length + ' transactions')}</Badge>
          </div>
          <div class="v3-grid">
            {#each rejected as it (it.id)}
              <article class="v3-card">
                <div class="v3-sechead">
                  <div class="v3-row" style="flex-wrap:nowrap;min-width:0">
                    <span class="v3-avatar" aria-hidden="true">{initialsOf(memberName(it))}</span>
                    <div style="min-width:0">
                      <span class="v3-li__title">{memberName(it)}</span>
                      <span class="v3-note">{relDate(it.date, today)} · {shortDate(it.date)}</span>
                    </div>
                  </div>
                  <span class="v3-amount" style="font-size:var(--text-h5-size)">{money(amountOf(it), cur)}</span>
                </div>
                <div class="v3-row">
                  <Badge tone="error"><Icon name="close" size="sm" /> {t('Ditolak', 'Rejected')}</Badge>
                  <Badge tone={it.kind === 'income' ? 'success' : 'neutral'}>{kindLabel(it.kind)}</Badge>
                  {#if it.category_name}
                    <Badge tone="neutral"><Icon name="tag" size="sm" /> {it.category_name}</Badge>
                  {/if}
                  {#if it.account_name}
                    <Badge tone="neutral"><Icon name="wallet" size="sm" /> {it.account_name}</Badge>
                  {/if}
                </div>
                {#if it.note}
                  <p class="v3-hint" style="color:var(--color-text)">{it.note}</p>
                {/if}
                {#if it.rejection_reason}
                  <div class="v3-card v3-card--soft" style="padding:var(--space-3);gap:var(--space-1)">
                    <span class="v3-note">{t('Alasan penolakan', 'Rejection reason')}</span>
                    <p class="v3-hint" style="color:var(--color-text)">{it.rejection_reason}</p>
                  </div>
                {/if}
                {#if it.approved_at}
                  <span class="v3-note">{t('Waktu keputusan:', 'Decided')} {formatDateTimeShort(it.approved_at)}</span>
                {/if}
              </article>
            {/each}
          </div>
        </section>
      {/if}
    {/if}
  {/if}
</div>

<Sheet bind:open={rejectOpen} title={t('Tolak transaksi', 'Reject transaction')} onclose={() => { rejectError = ''; rejecting = null; }}>
  <form class="v3-sheet-form" onsubmit={(e) => { e.preventDefault(); void submitReject(); }}>
    {#if rejecting}
      <div class="v3-card v3-card--soft" style="gap:var(--space-1)">
        <div class="v3-kv"><span>{memberName(rejecting)}</span><span>{money(amountOf(rejecting), cur)}</span></div>
        <span class="v3-note">{shortDate(rejecting.date)}{rejecting.category_name ? ' · ' + rejecting.category_name : ''}{rejecting.note ? ' · ' + rejecting.note : ''}</span>
      </div>
    {/if}
    {#if rejectError}
      <div class="bd-alert bd-alert--error" role="alert">
        <Icon name="error" class="bd-alert__icon" />
        <div class="bd-alert__body"><span>{rejectError}</span></div>
      </div>
    {/if}
    <Textarea
      label={t('Alasan penolakan', 'Rejection reason')}
      bind:value={reason}
      rows={3}
      maxlength={300}
      placeholder={t('Contoh: kategori salah, nominal tidak sesuai, atau belum ada bukti', 'Example: wrong category, incorrect amount, or no receipt yet')}
      error={rejectError && !reason.trim() ? rejectError : undefined}
    />
    <p class="v3-note">{t('Anggota yang mencatat transaksi bisa melihat alasannya. Gunakan maksimal 300 karakter.', 'The reason will be visible to the member who recorded the transaction. At most 300 characters.')}</p>  </form>

    {#snippet footer()}
      <Button variant="ghost" onclick={() => (rejectOpen = false)} disabled={savingReject}>{t('Batal', 'Cancel')}</Button>
      <span class="bd-spacer" style="flex:1"></span>
      <Button variant="danger" loading={savingReject} disabled={savingReject || !reason.trim()} onclick={submitReject}>{t('Tolak transaksi', 'Reject transaction')}</Button>
    {/snippet}
</Sheet>
