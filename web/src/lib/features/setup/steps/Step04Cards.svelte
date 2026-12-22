<script lang="ts">
  import Input from '$lib/ui/Input.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import Switch from '$lib/ui/Switch.svelte';
  import Button from '$lib/ui/Button.svelte';
  import AccountAvatar from '$lib/ui/AccountAvatar.svelte';
  import RowCard from '../RowCard.svelte';
  import { repo } from '$lib/db/repo';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { uuidv7 } from '$domain/uuid.js';
  import { parseMinorText } from '$lib/features/accounts/moneytext';
  import { formatMoney } from '$lib/i18n/format';
  import { t } from '$lib/i18n/lang.svelte';

  interface Row { key: string; name: string; limit: string; stmt: string; due: string; bill: string; shared: boolean }
  let { data = $bindable() }: { data?: { rows: Row[]; sharedLimit?: string } } = $props();
  // Each member enters their own cards: owner_member_id is always the signed-in member (2026-12-12).
  const blank = (): Row => ({ key: uuidv7(), name: '', limit: '', stmt: '25', due: '10', bill: '', shared: false });
  if (!data) data = { rows: [] };
  if (data.sharedLimit === undefined) data.sharedLimit = '';
  const existing = $derived(ledger.accounts.filter((a) => a.kind === 'credit_card' && !a.archived));
  // A shared-limit group: two or more cards draw from ONE pool limit (example: three BCA cards, Rp 5.000.000).
  const sharedRows = $derived(data!.rows.filter((r) => r.shared));
  const groupMode = $derived(sharedRows.length >= 2);
  let error = $state('');
  let rowErr = $state<Record<string, string>>({});
  let sharedLimitErr = $state('');

  let poolSeeded = $state(false);
  $effect(() => {
    // Default the pool limit once, from the first card that joined the group (entered once).
    if (!poolSeeded && groupMode && !data!.sharedLimit) {
      data!.sharedLimit = sharedRows[0]?.limit ?? '';
      poolSeeded = true;
    }
  });

  /** Group key stored in accounts.limit_group: the common first word of the card names ("BCA …" -> "bca"). */
  function deriveGroupKey(rows: Row[]): string {
    const firsts = rows.map((r) => (r.name.trim().split(/\s+/)[0] ?? '').toLowerCase().replace(/[^a-z0-9]/g, ''));
    const same = firsts.length > 0 && firsts.every((f) => f.length > 0 && f === firsts[0]);
    const key = same ? firsts[0] : 'gabungan';
    return key.slice(0, 60);
  }

  export function validate(): string | null {
    rowErr = {};
    error = '';
    sharedLimitErr = '';
    const names = [...ledger.accounts.map((a) => a.name.trim().toLowerCase())];
    const pool = groupMode ? parseMinorText(data!.sharedLimit ?? '', 'IDR') : null;
    if (groupMode && (!pool || pool <= 0)) sharedLimitErr = t('Limit bersama harus lebih dari 0.', 'The shared limit must be greater than 0.');
    for (const r of data!.rows) {
      const inGroup = groupMode && r.shared;
      const lim = inGroup ? pool : parseMinorText(r.limit, 'IDR');
      const sd = Number(r.stmt);
      const dd = Number(r.due);
      const bill = r.bill.trim() ? parseMinorText(r.bill, 'IDR') : 0;
      if (!r.name.trim()) rowErr[r.key] = t('Isi nama kartu.', 'Card name is required.');
      else if (names.includes(r.name.trim().toLowerCase()) || data!.rows.filter((x) => x.name.trim().toLowerCase() === r.name.trim().toLowerCase()).length > 1) rowErr[r.key] = t('Tiap dompet harus punya nama berbeda.', 'Account names must be unique.');
      else if (!lim || lim <= 0) rowErr[r.key] = inGroup ? t('Limit bersama harus lebih dari 0.', 'The shared limit must be greater than 0.') : t('Limit harus lebih dari 0.', 'The limit must be greater than 0.');
      else if (!(sd >= 1 && sd <= 31) || !(dd >= 1 && dd <= 31)) rowErr[r.key] = t('Isi tanggal cetak tagihan dan tanggal jatuh tempo dengan angka 1–31.', 'Statement and due dates must be 1–31.');
      else if (bill === null || bill < 0) rowErr[r.key] = t('Isi tagihan saat ini dengan angka 0 atau lebih.', 'Current bill must be 0 or more.');
    }
    if (sharedLimitErr) return t('Periksa limit bersama.', 'Check the shared limit.');
    return Object.keys(rowErr).length ? t('Periksa kartu yang ditandai.', 'Check the highlighted cards.') : null;
  }
  export async function commit() {
    const group = groupMode;
    const pool = group ? parseMinorText(data!.sharedLimit ?? '', 'IDR') ?? 0 : 0;
    const key = group ? deriveGroupKey(sharedRows) : null;
    let sort = ledger.accounts.reduce((m, a) => Math.max(m, a.sort), 0);
    await repo.batch(
      data!.rows.map((r) => ({
        entity: 'accounts' as const,
        id: uuidv7(),
        data: {
          name: r.name.trim(), kind: 'credit_card', currency: 'IDR', opening_balance: -(r.bill.trim() ? (parseMinorText(r.bill, 'IDR') ?? 0) : 0), opening_date: session.today,
          owner_member_id: session.memberId, icon: 'credit-card', colour: 'cat-5', include_in_total: 1,
          credit_limit: group && r.shared ? pool : parseMinorText(r.limit, 'IDR'), statement_day: Number(r.stmt),
          due_day: Number(r.due), limit_group: group && r.shared ? key : null, sort: (sort += 10)
        }
      }))
    );
    data!.rows = [];
    data!.sharedLimit = '';
  }
</script>

<div class="bd-page" style="gap:var(--space-4)">
  <p class="bd-muted">{t('Opsional. Tambahkan kartu kredit agar Bendahara menampilkan tagihan dan jatuh tempo secara otomatis. Beberapa kartu bisa memakai satu limit bersama (mis. Mastercard + UnionPay + KKI BCA).', 'Optional. Record credit cards so bills and due dates appear automatically. Several cards can share one limit (e.g. Mastercard + UnionPay + KKI BCA).')}</p>
  {#if existing.length}
    <div class="bd-card">
      {#each existing as a (a.id)}
        <div class="bd-item" style="cursor:default"><AccountAvatar id={a.id} /><span class="bd-item__body"><span class="bd-item__title">{a.name}</span><span class="bd-item__sub">{t('Limit ', 'Limit ')}{formatMoney(a.credit_limit ?? 0, 'IDR')}{a.limit_group ? t(' · limit bersama ', ' · shared limit ') + a.limit_group.toUpperCase() : ''}</span></span></div>
      {/each}
    </div>
  {/if}
  {#each data.rows as r, i (r.key)}
    <RowCard title={t('Kartu ' + (existing.length + i + 1), 'Card ' + (existing.length + i + 1))} onremove={() => (data!.rows = data!.rows.filter((x) => x.key !== r.key))}>
      <Input label={t('Nama kartu', 'Card name')} bind:value={r.name} error={rowErr[r.key]} placeholder={t('Contoh: BCA Card', 'Example: BCA Card')} />
      {#if groupMode && r.shared}
        <p class="bd-muted" style="margin:0;font-size:var(--text-sm-size)">{t('Kartu ini memakai limit bersama.', 'The limit follows the shared group below.')}</p>
      {:else}
        <MoneyInput label={t('Limit', 'Limit')} bind:value={r.limit} placeholder="20.000.000" />
      {/if}
      <div class="bd-grid-2">
        <Input label={t('Tanggal cetak tagihan', 'Statement date')} bind:value={r.stmt} inputmode="numeric" />
        <Input label={t('Jatuh tempo', 'Due date')} bind:value={r.due} inputmode="numeric" />
      </div>
      <MoneyInput label={t('Tagihan saat ini', 'Current bill')} bind:value={r.bill} />
      <Switch bind:checked={r.shared} label={t('Pakai limit bersama', 'Join shared limit')} help={t('Beberapa kartu memakai satu limit dan satu tagihan gabungan.', 'Several cards share one limit and one combined bill.')} />
    </RowCard>
  {/each}
  {#if groupMode}
    <div class="bd-card bd-card--pad" data-testid="shared-limit">
      <MoneyInput label={t('Limit bersama', 'Shared limit')} bind:value={data.sharedLimit} placeholder="5.000.000" error={sharedLimitErr} help={t('Satu limit bersama untuk ' + sharedRows.length + ' kartu.', 'One limit for the ' + sharedRows.length + ' cards above.')} />
      <p class="bd-muted" style="margin:var(--space-2) 0 0;font-size:var(--text-sm-size)">{t('Bayar tagihan gabungan dengan sekali bayar. Bendahara mencatat pembayaran per kartu.', 'One combined bill, paid with one payment (recorded per card).')}</p>
    </div>
  {/if}
  {#if error}<div class="bd-error" role="alert">{error}</div>{/if}
  <Button variant="secondary" icon="plus" onclick={() => data!.rows.push(blank())}>{t('Tambah kartu', 'Add card')}</Button>
</div>
