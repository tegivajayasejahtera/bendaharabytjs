<script lang="ts">
  import '$lib/features/v3-modes/modes.css';
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { pageTitle } from '$lib/i18n/strings';
  import { session } from '$lib/stores/session.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { switchSpace } from '$lib/ui/spaceSwitch';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Input from '$lib/ui/Input.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import { getPrive, setPriveAccount, priveTransfer, type PriveResponse, type PriveHistoryItem } from '$lib/features/v3-modes/api';
  import { money, parseMoneyField, errorText, isOwnerNow, kindLabel, shortDate } from '$lib/features/v3-modes/shared';
  import { t } from '$lib/i18n/lang.svelte';

  let data = $state<PriveResponse | null>(null);
  let loading = $state(true);
  let loadError = $state('');

  const owner = $derived(isOwnerNow());
  const spaceId = $derived(session.ledgerId);
  const today = $derived(session.today);
  const personalSpace = $derived(session.spaces.find((s) => s.mode === 'personal') ?? null);
  const businessAccounts = $derived(
    ledger.accounts
      .filter((a) => !a.archived && a.currency === 'IDR' && ['cash', 'bank', 'ewallet'].includes(a.kind))
      .sort((a, b) => a.sort - b.sort)
  );
  const accountOptions = $derived(businessAccounts.map((a) => ({ value: a.id, label: a.name + ' · ' + kindLabel(a.kind) })));
  const personalOptions = $derived((data?.personal_accounts ?? []).map((a) => ({ value: a.id, label: a.name + ' · ' + kindLabel(a.kind) })));

  async function load(silent = false) {
    if (!owner) {
      loading = false;
      loadError = '';
      return;
    }
    if (!silent) loading = true;
    loadError = '';
    try {
      data = await getPrive(spaceId);
    } catch (e) {
      if (!silent) loadError = errorText(e, t('Data Prive tidak dapat dimuat.', 'Prive data could not be loaded.'));
      else toast(errorText(e, t('Data Prive tidak dapat diperbarui.', 'Prive data could not be refreshed.')), { tone: 'error' });
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (!accountId && businessAccounts.length) accountId = businessAccounts[0].id;
  });

  onMount(() => {
    void load();
  });

  // --------------------------------------------------------- connect

  let connectId = $state('');
  let connecting = $state(false);
  let connectError = $state('');

  async function connect() {
    if (connecting) return;
    if (!connectId) {
      connectError = t('Pilih dompet pribadi yang akan dihubungkan.', 'Choose the personal wallet to link.');
      return;
    }
    connecting = true;
    connectError = '';
    try {
      await setPriveAccount(spaceId, connectId);
      toast(t('Dompet Prive terhubung.', 'Prive wallet linked.'), { tone: 'success' });
      connectId = '';
      await load(true);
    } catch (e) {
      connectError = errorText(e, t('Dompet Prive tidak dapat dihubungkan.', 'Prive wallet could not be linked.'));
    } finally {
      connecting = false;
    }
  }

  let confirmOpen = $state(false);

  async function disconnect() {
    try {
      await setPriveAccount(spaceId, null);
      toast(t('Tautan dompet Prive diputus.', 'Prive wallet unlinked.'), { tone: 'success' });
      await load(true);
    } catch (e) {
      toast(errorText(e, t('Dompet Prive tidak dapat diputus.', 'Prive wallet could not be unlinked.')), { tone: 'error' });
    }
  }

  // -------------------------------------------------------- transfer

  let direction = $state<'deposit' | 'withdraw'>('deposit');
  let accountId = $state('');
  let amountText = $state('');
  let date = $state(session.today);
  let note = $state('');
  let saving = $state(false);
  let formError = $state('');
  let errors = $state<{ account?: string; amount?: string; date?: string; note?: string }>({});

  const dirTitle = $derived(direction === 'deposit' ? t('Setor ke Prive', 'Deposit to Prive') : t('Tarik dari Prive', 'Withdraw from Prive'));

  async function submitTransfer() {
    if (saving) return;
    if (!data?.enabled) {
      formError = t('Hubungkan dompet Prive sebelum mencatat transfer.', 'Link a Prive wallet first.');
      return;
    }
    const errs: typeof errors = {};
    if (!accountId || !businessAccounts.some((a) => a.id === accountId)) errs.account = t('Pilih dompet usaha.', 'Choose a business wallet.');
    let amount = 0;
    if (!amountText.trim()) errs.amount = t('Nominal wajib diisi.', 'Amount is required.');
    else {
      const parsed = parseMoneyField(amountText, 'IDR');
      if (parsed === null || !Number.isInteger(parsed) || parsed <= 0) errs.amount = t('Nominal harus lebih dari 0.', 'Amount must be greater than 0.');
      else amount = parsed;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errs.date = t('Tanggal tidak valid.', 'Invalid date.');
    if (note.length > 200) errs.note = t('Catatan maksimal 200 karakter.', 'Note is at most 200 characters.');
    errors = errs;
    if (Object.keys(errs).length) return;
    saving = true;
    formError = '';
    try {
      await priveTransfer(spaceId, { direction, account_id: accountId, amount, note: note.trim(), date });
      toast(direction === 'deposit' ? t('Setoran ke Prive tercatat di kedua ruang.', 'Deposit to Prive recorded in both spaces.') : t('Penarikan dari Prive tercatat di kedua ruang.', 'Withdrawal from Prive recorded in both spaces.'), { tone: 'success' });
      amountText = '';
      note = '';
      await load(true);
    } catch (e) {
      formError = errorText(e, t('Transfer Prive tidak dapat disimpan.', 'Prive transfer could not be saved.'));
    } finally {
      saving = false;
    }
  }

  function historySide(h: PriveHistoryItem): { label: string; dir: 'in' | 'out' } {
    return h.kind === 'expense' ? { label: t('Setor ke Prive', 'Deposit to Prive'), dir: 'out' } : { label: t('Tarik dari Prive', 'Withdraw from Prive'), dir: 'in' };
  }
</script>

<svelte:head><title>{pageTitle(t('Prive', 'Prive'))}</title></svelte:head>

<div class="bd-page v3-page">
  {#if !owner}
    <Alert tone="info" title={t('Hanya Owner yang dapat memakai Prive', 'Only the Owner can use Prive')}>
      {t('Prive mencatat penarikan uang dari usaha dan setoran ke usaha oleh Owner. Hanya Owner yang bisa menghubungkan dompet Prive dan mencatat transfer.', 'Prive records money the Owner takes from the business or deposits into it. Only the Owner can link the Prive wallet and record its transfers.')}
    </Alert>
    <div class="v3-card">
      <h2 class="v3-sectitle">{t('Cara kerja Prive', 'How Prive works')}</h2>
      <p class="v3-hint">{t('Setoran ke Prive mengurangi saldo usaha dan menambah saldo dompet pribadi. Penarikan dari Prive menambah saldo usaha dan mengurangi saldo dompet pribadi. Setiap transfer tercatat di ruang Bisnis dan Pribadi.', 'Depositing to Prive reduces the business balance and adds to the personal wallet. Withdrawing from Prive does the opposite: it adds to the business balance and reduces the personal wallet. Each transfer is recorded in both spaces: Business and Personal.')}</p>
      <div class="v3-actions"><Button variant="secondary" href={base + '/ruang'} icon="settings">{t('Ruang & anggota', 'Space & members')}</Button></div>
    </div>
  {:else}
    <ModeState loading={loading} error={loadError} onretry={load} label={t('Memuat data Prive…', 'Loading Prive data…')} />

    {#if !loading && !loadError && data}
      <!-- Explanation -->
      <section class="v3-card v3-card--accent" aria-label={t('Cara kerja Prive', 'How Prive works')}>
        <div class="v3-row" style="flex-wrap:nowrap;align-items:flex-start">
          <Icon name="arrow-right-left" />
          <div class="v3-li__body">
            <span class="v3-li__title">{t('Uang Owner di usaha', 'Owner money in the business')}</span>
            <p class="v3-hint">{t('Setoran ke Prive mengurangi saldo usaha dan menambah saldo dompet pribadi. Penarikan dari Prive berdampak sebaliknya. Transfer tercatat di kedua ruang.', 'Depositing to Prive reduces the business balance and adds to the personal wallet. Withdrawing from Prive does the opposite. Recorded in both spaces.')}</p>
          </div>
        </div>
      </section>

      {#if !data.enabled}
        <section class="v3-card" aria-label={t('Hubungkan dompet Prive', 'Link Prive wallet')}>
          <div class="v3-row" style="flex-wrap:nowrap;align-items:flex-start">
            <Icon name="lock" />
            <div class="v3-li__body">
              <h2 class="v3-sectitle">{t('Hubungkan dompet Prive', 'Link Prive wallet')}</h2>
              <p class="v3-hint">{t('Pilih satu dompet IDR jenis tunai, bank, atau dompet digital di ruang Pribadi untuk menerima uang Prive.', 'Choose one wallet in your Personal space (IDR cash, bank, or e-wallet) that will receive Prive money.')}</p>
            </div>
          </div>
          {#if personalOptions.length === 0}
            <Alert tone="warning" title={t('Belum ada dompet pribadi IDR', 'No IDR personal wallet yet')}>
              {t('Buat dompet IDR di ruang Pribadi dengan jenis tunai, bank, atau dompet digital. Lalu kembali ke halaman ini.', 'Create an IDR cash, bank, or e-wallet in Personal space first, then come back here.')}
            </Alert>
            <div class="v3-actions">
              {#if personalSpace}
                <Button variant="primary" icon="user" onclick={() => switchSpace(personalSpace.id)}>{t('Buka ruang Pribadi', 'Open Personal space')}</Button>
              {/if}
              <Button variant="secondary" href={base + '/ruang'} icon="settings">{t('Ruang & anggota', 'Space & members')}</Button>
            </div>
          {:else}
            {#if connectError}
              <div class="bd-alert bd-alert--error" role="alert">
                <Icon name="error" class="bd-alert__icon" />
                <div class="bd-alert__body"><span>{connectError}</span></div>
              </div>
            {/if}
            <Select label={t('Dompet pribadi', 'Personal wallet')} bind:value={connectId} options={personalOptions} placeholder={t('Pilih dompet pribadi…', 'Choose a personal wallet…')} />
            <div class="v3-actions">
              <Button variant="primary" icon="link" loading={connecting} disabled={connecting || !connectId} onclick={connect}>{t('Hubungkan dompet', 'Link wallet')}</Button>
              {#if personalSpace}
                <Button variant="ghost" icon="user" onclick={() => switchSpace(personalSpace.id)}>{t('Buka ruang Pribadi', 'Open Personal space')}</Button>
              {/if}
            </div>
          {/if}
        </section>
      {:else}
        <section class="v3-card" aria-label={t('Dompet Prive terhubung', 'Prive wallet linked')}>
          <div class="v3-spread">
            <div class="v3-row" style="flex-wrap:nowrap;min-width:0">
              <span class="v3-avatar" aria-hidden="true"><Icon name="wallet" /></span>
              <div class="v3-li__body">
                <span class="v3-note">{t('Dompet Prive terhubung', 'Prive wallet linked')}</span>
                <span class="v3-li__title">{data.account?.name ?? t('Dompet pribadi', 'Personal wallet')}</span>
                <span class="v3-li__sub">{kindLabel(data.account?.kind)}{data.account?.currency ? ' · ' + data.account.currency : ''} · {t('di ruang Pribadi', 'in Personal space')}</span>
              </div>
            </div>
            <Button variant="ghost" size="sm" icon="close" onclick={() => (confirmOpen = true)}>{t('Putus tautan dompet Prive', 'Unlink')}</Button>
          </div>
        </section>

        <div class="v3-split">
          <section class="v3-card" aria-label={t('Catat transfer Prive', 'Record Prive transfer')}>
            <h2 class="v3-sectitle">{t('Catat transfer', 'Record transfer')}</h2>
            {#if formError}
              <div class="bd-alert bd-alert--error" role="alert">
                <Icon name="error" class="bd-alert__icon" />
                <div class="bd-alert__body"><span>{formError}</span></div>
              </div>
            {/if}

            <div class="v3-grid--2" role="group" aria-label={t('Arah transfer', 'Transfer direction')}>
              <button type="button" class="v3-opt v3-dirbtn" aria-pressed={direction === 'deposit'} onclick={() => (direction = 'deposit')}>
                <span class="v3-opt__label"><Icon name="arrow-down" size="sm" /> {t('Setor ke Prive', 'Deposit to Prive')}</span>
                <span class="v3-note">{t('Uang keluar dari usaha, masuk ke dompet pribadi.', 'Money leaves the business and enters the personal wallet.')}</span>
              </button>
              <button type="button" class="v3-opt v3-dirbtn" aria-pressed={direction === 'withdraw'} onclick={() => (direction = 'withdraw')}>
                <span class="v3-opt__label"><Icon name="arrow-up" size="sm" /> {t('Tarik dari Prive', 'Withdraw from Prive')}</span>
                <span class="v3-note">{t('Uang masuk ke usaha, diambil dari dompet pribadi.', 'Money enters the business, taken from the personal wallet.')}</span>
              </button>
            </div>

            <form class="v3-fields" onsubmit={(e) => { e.preventDefault(); void submitTransfer(); }}>
              {#if accountOptions.length === 0}
                <Alert tone="warning" title={t('Belum ada dompet usaha IDR', 'No IDR business wallet yet')}>
                  {t('Buka menu Dompet. Tambah dompet IDR dengan jenis tunai, bank, atau dompet digital.', 'Add an IDR cash, bank, or e-wallet in the Wallets menu first.')}
                </Alert>
                <div class="v3-actions"><Button variant="secondary" href={base + '/akun'} icon="wallet">{t('Buka Dompet', 'Open Wallets')}</Button></div>
              {:else}
                <Select label={t('Dompet usaha', 'Business wallet')} bind:value={accountId} options={accountOptions} placeholder={t('Pilih dompet usaha…', 'Choose a business wallet…')} error={errors.account} />
              {/if}
              <MoneyInput label={t('Nominal', 'Amount')} bind:value={amountText} currency="IDR" error={errors.amount} placeholder="0" required />
              <div class="v3-fields--row">
                <Input label={t('Tanggal', 'Date')} type="date" bind:value={date} error={errors.date} max={today} required />
                <Input label={t('Catatan (opsional)', 'Note (optional)')} bind:value={note} maxlength={200} error={errors.note} placeholder={t('Contoh: kebutuhan pribadi', 'Example: personal expenses')} />
              </div>
              <p class="v3-note">{t('Saldo usaha dan saldo dompet pribadi diperbarui setelah data disinkronkan.', 'The business balance and personal wallet update after the data syncs.')}</p>
              <div class="v3-actions">
                <Button variant="primary" loading={saving} disabled={saving || accountOptions.length === 0} onclick={submitTransfer}>
                  {saving ? t('Menyimpan…', 'Saving…') : dirTitle}
                </Button>
              </div>
            </form>
          </section>

          <section class="v3-card" aria-label={t('Riwayat Prive', 'Prive history')}>
            <div class="v3-sechead">
              <h2 class="v3-sectitle">{t('Riwayat Prive', 'Prive history')}</h2>
              {#if data.history.length}<Badge tone="neutral">{t(data.history.length + ' catatan', data.history.length + ' records')}</Badge>{/if}
            </div>
            {#if data.history.length === 0}
              <p class="v3-quiet">{t('Belum ada transfer Prive. Catatan pertama akan muncul di sini dan di ruang Pribadi.', 'No Prive transfers yet. The first record will appear here and in Personal space.')}</p>
            {:else}
              <ul class="v3-list">
                {#each data.history as h (h.id)}
                  {@const side = historySide(h)}
                  <li>
                    <div class="v3-li__body">
                      <span class="v3-li__title">{side.label}</span>
                      <span class="v3-li__sub">
                        {shortDate(h.date)}{#if h.category_name} · {h.category_name}{/if}{#if h.note} · {h.note}{/if}
                      </span>
                    </div>
                    <span class="v3-amount" class:v3-amount--in={side.dir === 'in'} class:v3-amount--out={side.dir === 'out'}>
                      {side.dir === 'in' ? '+' : '−'}{money(h.amount, 'IDR')}
                    </span>
                  </li>
                {/each}
              </ul>
            {/if}
          </section>
        </div>
      {/if}

      <div class="v3-actions">
        <Button variant="ghost" icon="settings" href={base + '/ruang'}>{t('Ruang & anggota', 'Space & members')}</Button>
      </div>
    {/if}
  {/if}
</div>

<ConfirmDialog
  bind:open={confirmOpen}
  title={t('Putus tautan dompet Prive?', 'Unlink Prive wallet?')}
  message={t('Untuk mencatat transfer Prive baru, hubungkan kembali dompet pribadi. Riwayat tetap tersimpan.', 'New Prive transfers cannot be recorded until a personal wallet is linked again. History stays saved.')}
  confirmLabel={t('Putus tautan dompet Prive', 'Unlink')}
  danger
  onconfirm={disconnect}
/>
