<script lang="ts">
  import Sheet from '$lib/ui/Sheet.svelte';
  import Tabs from '$lib/ui/Tabs.svelte';
  import Button from '$lib/ui/Button.svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import CountUp from '$lib/ui/CountUp.svelte';
  import Keypad from './Keypad.svelte';
  import CategoryGrid, { type Tile } from './CategoryGrid.svelte';
  import PickSheet, { type PickItem } from './PickSheet.svelte';
  import DetailSheet from './DetailSheet.svelte';
  import { accountFitsKind, conversionPreview, savedHoldMs, tileIds } from './preview';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import { ui, toast, type AddSheetState } from '$lib/stores/ui.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { frequentCategories, lastAccountId, rateAt } from '$lib/stores/selectors';
  import { addTx, updateTx, deleteTx, deleteTxWithUndo } from '$lib/actions/tx';
  import { press, keyFromEvent, parseAmount, displayExpression, hasOperator } from '$lib/i18n/keypad';
  import { formatMoney, formatDateRel, formatNumber } from '$lib/i18n/format';
  import { exponent } from '$domain/currency.js';
  import { convert, toMinor, toMajor } from '$domain/money.js';
  import { CURRENCIES, POPULAR } from '$domain/currency.js';
  import { uuidv7 } from '$domain/uuid.js';
  import { addDays } from '$domain/date.js';
  import { haptic } from '$lib/motion/haptics';
  import { isReduced } from '$lib/motion/reduced.svelte';
  import { categoryName } from '$lib/features/transactions/labels';
  import { ACCOUNT_KIND_ICON } from '$lib/ui/icons/registry';
  import { ACCOUNT_KIND_LABEL } from '$lib/i18n/strings';
  import type { Transaction } from '$lib/api/types';
  import { clearDraft, readDraft, writeDraft } from '$lib/features/drafts/drafts';
  import { isDraftExpired } from '$lib/features/drafts/snapshot';
  import DraftBanner from '$lib/features/drafts/DraftBanner.svelte';
  import CategoryForm from '$lib/features/categories/CategoryForm.svelte';
  import { boot } from '$lib/boot.svelte';
  import { api, ApiError } from '$lib/api/client';
  import { onDestroy } from 'svelte';
  import { t } from '$lib/i18n/lang.svelte';

  type Kind = 'expense' | 'income' | 'transfer';

  /** Everything the member typed into the sheet, enough to resume after a reload (feedback 11). */
  interface AddDraft {
    kind: Kind;
    expr: string;
    accountId: string;
    toAccountId: string;
    categoryId: string;
    date: string;
    memberId: string;
    note: string;
    tagIds: string[];
    feeText: string;
    curChoice: string | null;
    rateTypedText: string;
    rateAccText: string;
    toAmountText: string;
    draftId: string;
  }

  const NEW_DRAFT = 'transaksi:baru';

  let open = $state(false);
  let lastToken = -1;
  let editing = $state<Transaction | null>(null);

  let kind = $state<Kind>('expense');
  let expr = $state('');
  let accountId = $state('');
  let toAccountId = $state('');
  let categoryId = $state('');
  let date = $state('');
  let memberId = $state('');
  let note = $state('');
  let tagIds = $state<string[]>([]);
  let feeText = $state('');
  let curChoice = $state<string | null>(null);
  let rateTypedText = $state('');
  let rateAccText = $state('');
  let toAmountText = $state('');
  let draftId = $state(uuidv7());
  let error = $state('');
  let shake = $state(false);
  let busy = $state(false);
  let saved = $state(false);
  /** The sheet was reopened from a stored draft: show the calm "Draf dilanjutkan" banner. */
  let restored = $state(false);
  /** True while the form is mounted; the write effect stays off after a save/close (feedback 11). */
  let active = $state(false);
  /** A snapshot was queued, so an emptied form must delete it instead of writing a blank one. */
  let wroteDraft = false;
  let bootChecked = false;

  let pickAccount = $state(false);
  let pickTo = $state(false);
  let pickCategory = $state(false);
  let pickCurrency = $state(false);
  let pickDate = $state(false);
  let addCategoryOpen = $state(false);
  let detail = $state(false);
  let listening = $state(false);
  let captureMsg = $state('');
  let captureBusy = $state(false);
  let recog: any = null;

  const account = $derived(ledger.account(accountId));
  const toAccount = $derived(ledger.account(toAccountId));
  const accCur = $derived(account?.currency ?? 'IDR');
  const typedCur = $derived(curChoice ?? accCur);
  const exp = $derived(exponent(typedCur));
  const typedMinor = $derived(parseAmount(expr, exp));
  const today = $derived(session.today);

  const parseRate = (txt: string): number | null => {
    const s = txt.trim().replace(/\./g, '').replace(',', '.');
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const autoRateTyped = $derived(typedCur === 'IDR' ? 1 : rateAt(typedCur, date || today));
  const autoRateAcc = $derived(accCur === 'IDR' ? 1 : rateAt(accCur, date || today));
  const rateTyped = $derived(typedCur === 'IDR' ? 1 : (parseRate(rateTypedText) ?? autoRateTyped));
  // when the typed currency equals the account currency, the single "Kurs" field is the account rate
  const rateAcc = $derived(accCur === 'IDR' ? 1 : accCur === typedCur ? rateTyped : (parseRate(rateAccText) ?? autoRateAcc));
  const rateMissing = $derived((typedCur !== 'IDR' && rateTyped === null) || (accCur !== 'IDR' && rateAcc === null));

  /** Amount in account currency (minor units). */
  const accMinor = $derived.by(() => {
    if (typedMinor === null) return null;
    if (typedCur === accCur) return typedMinor;
    if (rateTyped === null || rateAcc === null) return null;
    return convert(typedMinor, typedCur, accCur, rateTyped, rateAcc);
  });
  /** The account-currency amount shown as a quiet "≈ ..." line under a foreign-currency amount. */
  const convertedMinor = $derived(conversionPreview(typedMinor, accMinor, typedCur, accCur));

  const toCur = $derived(toAccount?.currency ?? accCur);
  const crossCurrency = $derived(kind === 'transfer' && !!toAccount && toCur !== accCur);
  const autoToMinor = $derived.by(() => {
    if (!crossCurrency || accMinor === null) return null;
    const ra = autoRateAcc;
    const rt = rateAt(toCur, date || today);
    if (ra === null || rt === null) return null;
    return convert(accMinor, accCur, toCur, rateAcc ?? ra, rt);
  });
  const toMinorVal = $derived.by(() => {
    if (!crossCurrency) return accMinor;
    const v = parseAmount(toAmountText, exponent(toCur));
    return v && v > 0 ? v : autoToMinor;
  });

  const valid = $derived(typedMinor !== null && typedMinor > 0 && accMinor !== null && accMinor > 0);
  const feeMinor = $derived(kind === 'transfer' && feeText.trim() ? (parseAmount(feeText, exponent(accCur)) ?? 0) : 0);

  // ---------------------------------------------------------------- lists
  // A credit card can be charged (expense) and paid off (transfer), never receive money, so it is
  // not offered as the account for Pemasukan (2026-12-12).
  const usableAccounts = $derived(ledger.accounts.filter((a) => !a.archived && accountFitsKind(kind, a.kind)));
  const accountItems = $derived<PickItem[]>(
    usableAccounts.map((a) => ({ id: a.id, label: a.name, sub: t(ACCOUNT_KIND_LABEL[a.kind], ({ cash: 'Cash', bank: 'Bank', ewallet: 'E-wallet', credit_card: 'Credit card', loan_payable: 'Payable', loan_receivable: 'Receivable' } as Record<string, string>)[a.kind] ?? ACCOUNT_KIND_LABEL[a.kind]) + (a.currency !== 'IDR' ? ' · ' + a.currency : ''), icon: a.icon !== 'wallet' ? a.icon : ACCOUNT_KIND_ICON[a.kind], colour: a.colour }))
  );
  const toItems = $derived<PickItem[]>(accountItems.filter((a) => a.id !== accountId));
  const catItems = $derived.by<PickItem[]>(() => {
    const k = kind === 'income' ? 'income' : 'expense';
    const out: PickItem[] = [];
    for (const p of ledger.categories.filter((c) => c.kind === k && !c.parent_id && !c.archived)) {
      out.push({ id: p.id, label: p.name, icon: p.icon, colour: p.colour });
      for (const c of ledger.categories.filter((x) => x.parent_id === p.id && !x.archived)) out.push({ id: c.id, label: c.name, icon: c.icon, colour: c.colour, depth: 1 });
    }
    return out;
  });
  const currencyItems = $derived.by<PickItem[]>(() => {
    const used = ledger.setting<string[]>('currencies');
    const first = [...new Set([...POPULAR, ...used])];
    const rest = CURRENCIES.map((c) => c.code).filter((c) => !first.includes(c));
    const name = (code: string) => CURRENCIES.find((c) => c.code === code)?.name ?? '';
    return [...first, ...rest].map((c) => ({ id: c, label: c, sub: name(c) }));
  });

  const tiles = $derived.by<Tile[]>(() => {
    if (kind === 'transfer') {
      // Same one-row rule as the categories ("Ke akun" reuses CategoryGrid): three accounts plus
      // "Semua", keeping a destination picked from the sheet visible in the third slot.
      const ids = tileIds(usableAccounts.filter((a) => a.id !== accountId).map((a) => a.id), toAccountId);
      return ids.flatMap((id) => {
        const a = ledger.account(id);
        return a ? [{ id: a.id, label: a.name, icon: a.icon !== 'wallet' ? a.icon : ACCOUNT_KIND_ICON[a.kind], colour: a.colour }] : [];
      });
    }
    // "Tiga teratas berdasarkan suggestion" (2026-12-12): three most-used + "Semua" in one
    // row; a pick outside the top three replaces the third tile so it stays visible.
    const ids = tileIds(frequentCategories(session.memberId, kind, 3), categoryId);
    return ids.flatMap((id) => {
      const c = ledger.category(id);
      return c ? [{ id: c.id, label: c.name, icon: c.icon, colour: c.colour }] : [];
    });
  });

  // ----------------------------------------------------------------- init
  function toExpr(minor: number, cur: string): string {
    const e = exponent(cur);
    const s = String(Math.abs(Math.round(minor))).padStart(e + 1, '0');
    if (!e) return s;
    const frac = s.slice(-e).replace(/0+$/, '');
    return s.slice(0, -e) + (frac ? ',' + frac : '');
  }

  function init(snap: AddDraft | null = null) {
    const st = ui.addSheet;
    error = '';
    shake = false;
    busy = false;
    saved = false;
    detail = false;
    restored = !!snap;
    wroteDraft = false;
    draftId = uuidv7();
    editing = st.mode === 'edit' && st.txId ? (ledger.get('transactions', st.txId) ?? null) : null;
    const src: Record<string, any> = { ...(editing ?? {}), ...(st.prefill ?? {}) };
    kind = (src.kind === 'income' || src.kind === 'transfer' ? src.kind : (st.kind === 'income' || st.kind === 'transfer' ? st.kind : 'expense')) as Kind;
    accountId = src.account_id ?? st.fromAccountId ?? lastAccountId(session.memberId) ?? '';
    // The remembered account can be a card from an earlier expense; a card cannot receive money,
    // so Pemasukan falls back to the first eligible account (2026-12-12).
    if (!src.account_id && kind === 'income' && ledger.account(accountId)?.kind === 'credit_card') {
      accountId = firstIncomeAccount() ?? '';
    }
    toAccountId = src.to_account_id ?? st.toAccountId ?? '';
    categoryId = src.category_id ?? '';
    date = src.date ?? today;
    memberId = src.member_id ?? session.memberId;
    note = src.note ?? '';
    tagIds = Array.isArray(src.tag_ids) ? [...src.tag_ids] : [];
    feeText = '';
    rateTypedText = '';
    rateAccText = '';
    toAmountText = '';
    curChoice = null;
    expr = '';
    if (src.amount) {
      const cur = src.orig_currency ?? ledger.account(accountId)?.currency ?? 'IDR';
      expr = toExpr(src.orig_amount ?? src.amount, cur);
      if (src.orig_currency) curChoice = src.orig_currency;
      if (editing && src.orig_currency && src.orig_amount) {
        const r = (editing.base_amount / (editing.orig_amount! / Math.pow(10, exponent(src.orig_currency))));
        rateTypedText = String(Math.round(r * 100) / 100).replace('.', ',');
      } else if (editing && editing.currency !== 'IDR') rateTypedText = String(editing.rate_to_base).replace('.', ',');
    }
    if (editing && editing.kind === 'transfer') {
      const child = ledger.transactions.find((t) => t.parent_id === editing!.id && !t.loan_id);
      if (child) feeText = toExpr(child.amount, editing.currency);
      if (editing.to_amount && ledger.account(editing.to_account_id)?.currency !== editing.currency) toAmountText = toExpr(editing.to_amount, ledger.account(editing.to_account_id)!.currency);
    }
    if (snap) applyDraft(snap);
  }

  /** Put a stored snapshot back into the form (on the same tick the sheet opens, so no flash). */
  function applyDraft(s: AddDraft) {
    kind = s.kind === 'income' || s.kind === 'transfer' ? s.kind : 'expense';
    expr = s.expr;
    accountId = s.accountId;
    toAccountId = s.toAccountId;
    categoryId = s.categoryId;
    date = s.date || today;
    memberId = s.memberId || session.memberId;
    note = s.note;
    tagIds = [...s.tagIds];
    feeText = s.feeText;
    curChoice = s.curChoice;
    rateTypedText = s.rateTypedText;
    rateAccText = s.rateAccText;
    toAmountText = s.toAmountText;
    draftId = s.draftId || draftId;
  }

  /** Snapshot of the form, in the shape stored under `transaksi:baru` / `transaksi:<id>`. */
  function snapshot(): AddDraft {
    return {
      kind, expr, accountId, toAccountId, categoryId, date, memberId, note, tagIds: [...tagIds], feeText, curChoice,
      rateTypedText, rateAccText, toAmountText, draftId
    };
  }

  /** The draft key for the open sheet; null when it was opened from another row (repeat last/conflict). */
  function draftName(st: AddSheetState = ui.addSheet): string | null {
    if (st.mode === 'edit' && st.txId) return 'transaksi:' + st.txId;
    if (st.mode === 'new' && !st.prefill) return NEW_DRAFT;
    return null;
  }

  /** A snapshot worth resuming: an amount or any non-default field (rule 5, feedback 11). */
  function hasContent(s: AddDraft | null | undefined): boolean {
    if (!s) return false;
    return (
      s.expr.trim() !== '' || s.note.trim() !== '' || s.feeText.trim() !== '' || s.rateTypedText.trim() !== '' ||
      s.rateAccText.trim() !== '' || s.toAmountText.trim() !== '' || s.categoryId !== '' || s.toAccountId !== '' ||
      s.tagIds.length > 0 || s.kind !== 'expense' || s.date !== today
    );
  }

  /** Read the form draft (if any) before opening, so a reload never flashes an empty form. */
  async function openSheet(token: number) {
    const st = ui.addSheet;
    const name = draftName(st);
    let snap: AddDraft | null = null;
    if (name) {
      if (st.mode === 'edit' && st.txId && !ledger.get('transactions', st.txId)) {
        // The transaction is gone (deleted on another device): never restore its snapshot.
        clearDraft(name);
      } else {
        const row = await readDraft<AddDraft>(name);
        if (row && !isDraftExpired(row.saved_at) && hasContent(row.value)) snap = row.value;
        else if (row) clearDraft(name);
      }
    }
    if (!ui.addSheet.open || ui.addSheet.token !== token) return;
    init(snap);
    active = true;
    open = true;
  }

  $effect(() => {
    const tk = ui.addSheet.token;
    const o = ui.addSheet.open;
    if (o && tk !== lastToken) {
      lastToken = tk;
      void openSheet(tk);
    } else if (!o) {
      open = false;
      active = false;
    }
  });

  // A draft left behind by a reload, a crash or the OS killing the PWA reopens the sheet on boot.
  // Waits for the ledger + identity so the restored account and member resolve (feedback 11).
  $effect(() => {
    if (bootChecked || boot.status !== 'ready' || !ledger.ready || !ledger.setupDone || !session.me) return;
    bootChecked = true;
    void (async () => {
      if (ui.addSheet.open) return;
      const row = await readDraft<AddDraft>(NEW_DRAFT);
      if (!row) return;
      if (isDraftExpired(row.saved_at) || !hasContent(row.value)) {
        clearDraft(NEW_DRAFT);
        return;
      }
      if (!ui.addSheet.open) ui.openAdd();
    })();
  });

  // Persist every change while the form is open; an emptied form leaves no draft behind (rule 5).
  $effect(() => {
    if (!active || saved) return;
    const name = draftName();
    if (!name) return;
    const snap = snapshot();
    if (!hasContent(snap)) {
      if (wroteDraft) {
        clearDraft(name);
        wroteDraft = false;
      }
      return;
    }
    writeDraft(name, snap);
    wroteDraft = true;
  });

  /** "Mulai baru": drop the draft and reset the form to its defaults. */
  function startOver() {
    const name = draftName();
    if (name) clearDraft(name);
    wroteDraft = false;
    init(null);
    active = true;
  }

  /** Leaving the sheet on purpose (X / backdrop / swipe / back) discards the draft. */
  function onClose() {
    const name = draftName();
    if (name) clearDraft(name);
    wroteDraft = false;
    active = false;
    ui.closeAdd();
  }

  /** The first account Pemasukan may use (never a credit card), or null when none exists. */
  const firstIncomeAccount = () => usableAccounts[0]?.id ?? null;

  // switching kind resets what no longer applies
  function setKind(k: string) {
    if (k === kind) return;
    kind = k as Kind;
    categoryId = '';
    toAccountId = '';
    error = '';
    if (kind === 'transfer') feeText = '';
    // a card picked for an expense cannot receive income (2026-12-12)
    if (kind === 'income' && ledger.account(accountId)?.kind === 'credit_card') accountId = firstIncomeAccount() ?? '';
  }

  // ------------------------------------------------ voice + receipt capture (v3)
  function parseVoiceAmount(text: string): number | null {
    const s = String(text || '').toLowerCase().replace(/rp\.?/g, ' ');
    const m = s.match(/(\d[\d.,]*)\s*(rb|ribu|k|jt|juta|m)?\b/);
    if (!m) return null;
    let raw = m[1].replace(/\.(?=\d{3}\b)/g, '').replace(/,(?=\d{3}\b)/g, '');
    raw = raw.replace(',', '.');
    let n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    const unit = m[2] || '';
    if (unit === 'rb' || unit === 'ribu' || unit === 'k') n *= 1000;
    else if (unit === 'jt' || unit === 'juta') n *= 1000000;
    else if (unit === 'm') n *= 1000000000;
    return Math.round(n);
  }

  function stopVoice() {
    try { recog?.stop?.(); } catch { /* ignore */ }
    recog = null;
    listening = false;
  }

  function startVoice() {
    if (listening) { stopVoice(); return; }
    const w = window as any;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) { captureMsg = t('Peramban ini tidak mendukung input suara.', 'Voice input is not supported by this browser.'); return; }
    try {
      captureMsg = '';
      recog = new SR();
      recog.lang = 'id-ID';
      recog.interimResults = false;
      recog.maxAlternatives = 1;
      recog.onresult = (ev: any) => {
        const text = String(ev.results?.[0]?.[0]?.transcript ?? '').trim();
        if (!text) return;
        const amt = parseVoiceAmount(text);
        if (amt && kind !== 'transfer') expr = String(amt);
        note = note.trim() ? note : text.slice(0, 500);
        captureMsg = amt ? t('Hasil input suara: ' + text, 'Recorded from voice: ' + text) : t('Teks dari suara masuk ke Catatan. Isi nominal secara manual.', 'Voice text filled into the note; enter the amount manually.');
      };
      recog.onerror = (ev: any) => {
        const code = String(ev?.error || '');
        captureMsg = code === 'not-allowed' || code === 'service-not-allowed' ? t('Akses ke mikrofon ditolak.', 'Microphone permission denied.') : t('Suara tidak terdengar jelas. Coba lagi.', 'Voice was not clear. Try again.');
      };
      recog.onend = () => { listening = false; recog = null; };
      recog.start();
      listening = true;
    } catch {
      listening = false;
      captureMsg = t('Gagal memulai input suara.', 'Voice input failed to start.');
    }
  }

  async function onReceiptFile(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || captureBusy) return;
    if (file.size > 8 * 1024 * 1024) { captureMsg = t('Foto struk maksimal 8 MB.', 'Receipt photo is at most 8 MB.'); return; }
    captureBusy = true;
    captureMsg = t('Memindai struk…', 'Reading receipt…');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api<{ ok: boolean; total: number; merchant?: string; date?: string | null; category?: string; note?: string }>('/scan/receipt', { form: fd, timeoutMs: 45000 });
      if (kind === 'transfer') setKind('expense');
      if (res.total > 0) expr = String(Math.round(res.total));
      if (res.date) date = res.date;
      const parts = [res.merchant, res.note].filter((x) => !!x && String(x).trim() !== '').map((x) => String(x).trim());
      if (parts.length) note = parts.join(' · ').slice(0, 500);
      if (res.category) {
        const key = res.category.toLowerCase();
        const cats = ledger.categories.filter((c) => !c.archived && c.kind === 'expense');
        const hit = cats.find((c) => c.name.toLowerCase() === key) || cats.find((c) => c.name.toLowerCase().includes(key) || key.includes(c.name.toLowerCase()));
        if (hit) categoryId = hit.id;
      }
      captureMsg = t('Struk sudah dipindai. Periksa nominal, kategori, dan tanggal.', 'Receipt read. Check the amount, category, and date.');
    } catch (e) {
      if (e instanceof ApiError && (e.status === 503 || e.code === 'ai_not_configured')) {
        captureMsg = t('Pindai struk belum tersedia karena server belum memiliki kunci AI.', 'Receipt scan is not active yet: the server has not configured an AI key.');
      } else {
        captureMsg = e instanceof Error ? e.message : t('Gagal memindai struk.', 'Failed to read the receipt.');
      }
    } finally {
      captureBusy = false;
    }
  }

  onDestroy(() => { try { recog?.abort?.(); } catch { /* ignore */ } });

  function onAccountPicked(id: string) {
    accountId = id;
    if (curChoice === null || ledger.account(id)?.currency === curChoice) curChoice = null;
    if (toAccountId === id) toAccountId = '';
  }

  // ----------------------------------------------------------------- keys
  function onkey(k: string) {
    expr = press(expr, k, exp);
    error = '';
  }
  function onWindowKey(e: KeyboardEvent) {
    if (!open || saved || detail || pickAccount || pickTo || pickCategory || pickCurrency || pickDate || addCategoryOpen) return;
    const tgt = e.target as HTMLElement | null;
    if (tgt && /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName)) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      void save();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = keyFromEvent(e.key);
    if (k) {
      e.preventDefault();
      onkey(k);
    }
  }

  // ----------------------------------------------------------------- save
  function fail(msg: string) {
    error = msg;
    shake = false;
    requestAnimationFrame(() => (shake = true));
    setTimeout(() => (shake = false), 300);
    haptic('error');
  }

  async function save() {
    if (busy || saved) return;
    if (!valid) {
      fail(rateMissing ? t('Kurs belum tersedia. Isi kurs secara manual.', 'No rate available yet, enter it manually.') : t('Nominal harus lebih dari 0.', 'Amount must be greater than 0.'));
      if (rateMissing) detail = true;
      return;
    }
    if (!accountId) return fail(t('Pilih dompet', 'Choose an account'));
    if (kind === 'transfer') {
      if (!toAccountId) return fail(t('Pilih dompet tujuan', 'Choose a destination account'));
    } else if (!categoryId) return fail(t('Pilih kategori', 'Choose a category'));
    busy = true;
    try {
      const orig = typedCur !== accCur;
      const draft = {
        id: editing?.id ?? (ui.addSheet.prefill?.id as string | undefined) ?? draftId,
        kind, date, account_id: accountId, to_account_id: kind === 'transfer' ? toAccountId : null, category_id: kind === 'transfer' ? null : categoryId,
        amount: accMinor!, to_amount: kind === 'transfer' ? (toMinorVal ?? accMinor!) : null, rate_to_base: accCur === 'IDR' ? 1 : (rateAcc ?? undefined),
        orig_amount: orig ? typedMinor : null, orig_currency: orig ? typedCur : null, member_id: memberId, note: note.trim(), tag_ids: tagIds, fee: feeMinor
      };
      if (editing) await updateTx(editing.id, draft);
      else {
        const tx = await addTx(draft);
        const label = kind === 'transfer' ? 'Transfer' : categoryName(categoryId);
        toast(t('Tersimpan', 'Saved') + ' \u00b7 ' + formatMoney(tx.amount, tx.currency) + ' \u00b7 ' + label, {
          tone: 'success',
          action: { label: t('Urungkan', 'Undo'), run: () => void deleteTx(tx.id).then(() => toast(t('Dibatalkan', 'Undone'))) }
        });
      }
      haptic('success');
      // The transaction is stored: the draft has done its job (rule 4, feedback 11).
      const name = draftName();
      if (name) clearDraft(name);
      wroteDraft = false;
      // Hold the success tick on the button, then close the sheet (2026-12-11).
      saved = true;
      await new Promise((r) => setTimeout(r, savedHoldMs(isReduced())));
      ui.closeAdd();
    } catch (e) {
      saved = false;
      fail(e instanceof Error ? e.message : t('Gagal menyimpan.', 'Failed to save.'));
    } finally {
      busy = false;
    }
  }

  async function remove() {
    if (!editing) return;
    const id = editing.id;
    const name = draftName();
    if (name) clearDraft(name);
    wroteDraft = false;
    active = false;
    ui.closeAdd();
    await deleteTxWithUndo(id);
  }

  const dateLabel = $derived(formatDateRel(date || today, today));
  const hasDetail = $derived(!!note.trim() || tagIds.length > 0 || feeMinor > 0 || rateTypedText.trim() !== '');
  const resultFormat = (n: number) => formatMoney(n, typedCur);
  const shownResult = $derived(typedMinor ?? 0);
</script>

<svelte:window onkeydown={onWindowKey} />

<Sheet bind:open title={editing ? t('Ubah transaksi', 'Edit transaction') : ''} label={editing ? t('Ubah transaksi', 'Edit transaction') : t('Tambah transaksi', 'Add transaction')} onclose={onClose}>
  <div class="add" data-testid="add-sheet">
    {#if restored}
      <DraftBanner onrestart={startOver} />
    {/if}
    {#if editing && editing.kind === 'adjustment'}
      <p class="bd-muted">{t('Penyesuaian saldo tidak bisa diubah. Hapus penyesuaian ini. Buat penyesuaian baru dari halaman dompet.', 'Balance adjustments cannot be edited. Delete it, then create a new adjustment from the accounts page.')}</p>
    {:else}
      {#if !editing}
        <div class="capture" aria-label={t('Cara catat cepat', 'Quick input')}>
          <button type="button" class="bd-chip" aria-pressed={listening} onclick={startVoice} disabled={captureBusy}>
            <Icon name={listening ? 'close' : 'mic'} size="sm" /> {listening ? t('Hentikan input suara', 'Stop') : t('Suara', 'Voice')}
          </button>
          <label class="bd-chip capture__file" class:is-busy={captureBusy}>
            <input type="file" accept="image/*" capture="environment" onchange={onReceiptFile} disabled={captureBusy} />
            <Icon name="camera" size="sm" /> {captureBusy ? t('Memindai…', 'Reading…') : t('Pindai struk', 'Scan receipt')}
          </label>
          {#if captureMsg}<span class="capture__msg" role="status">{captureMsg}</span>{/if}
        </div>
      {/if}
      <Tabs
        fill label={t('Jenis transaksi', 'Transaction type')} value={kind} onchange={setKind}
        items={[{ id: 'expense', label: t('Pengeluaran', 'Expense') }, { id: 'income', label: t('Pemasukan', 'Income') }, { id: 'transfer', label: t('Transfer', 'Transfer') }]}
      />
      <div class="amount" aria-live="polite">
        <div class="bd-caption expr" data-testid="expr">{hasOperator(expr) ? displayExpression(expr) : '\u00a0'}</div>
        <div class="row">
          <div class="bd-display result {typedMinor === null || typedMinor === 0 ? 'muted' : ''}" data-testid="amount-result">
            <CountUp value={shownResult} format={resultFormat} duration={150} />
          </div>
          <button type="button" class="cur" onclick={() => (pickCurrency = true)} aria-label={t('Mata uang ' + typedCur, 'Currency ' + typedCur)} data-testid="currency-chip">{typedCur}<Icon name="chevron-down" size="sm" /></button>
        </div>
        {#if convertedMinor !== null}
          <div class="bd-caption converted" data-testid="converted-amount">≈ {formatMoney(convertedMinor, accCur)}</div>
        {/if}
        {#if crossCurrency}
          <MoneyInput label={t('Nominal diterima (' + toCur + ')', 'Received (' + toCur + ')')} bind:value={toAmountText} currency={toCur} placeholder={autoToMinor !== null ? formatNumber(autoToMinor, toCur) : t('Isi nominal', 'Enter amount')} />
        {/if}
        {#if error}<div class="bd-error" role="alert" data-testid="add-error">{error}</div>
        {:else if rateMissing && typedMinor}<div class="bd-help">{t('Kurs belum tersedia. Isi kurs di Detail.', 'No rate available yet, enter it manually in Details.')}</div>{/if}
      </div>
      <div class="bd-chips" aria-label={t('Pengaturan transaksi', 'Transaction settings')}>
        <button type="button" class="bd-chip" onclick={() => (pickAccount = true)} data-testid="account-chip">{account?.name ?? t('Pilih dompet', 'Choose account')}<Icon name="chevron-down" size="sm" /></button>
        <button type="button" class="bd-chip" onclick={() => (pickDate = true)} data-testid="date-chip">{dateLabel}<Icon name="chevron-down" size="sm" /></button>
        <button type="button" class="bd-chip" aria-pressed={hasDetail} onclick={() => (detail = true)} data-testid="detail-chip">{t('Detail', 'Details')}<Icon name="chevron-down" size="sm" /></button>
      </div>
      <CategoryGrid
        {tiles} shake={shake && !!error && !error.startsWith('Nominal') && !error.startsWith('Amount')} value={kind === 'transfer' ? toAccountId : categoryId}
        label={kind === 'transfer' ? t('Dompet tujuan', 'To account') : t('Kategori', 'Category')} isCategory={kind !== 'transfer'}
        onpick={(id) => { if (kind === 'transfer') toAccountId = id; else categoryId = id; error = ''; }}
        onmore={() => (kind === 'transfer' ? (pickTo = true) : (pickCategory = true))}
        oncreate={kind === 'transfer' ? undefined : () => (addCategoryOpen = true)}
      />
      <Keypad {onkey} decimals={exp > 0} />
    {/if}
  </div>
  {#snippet footer()}
    {#if editing}
      <Button variant="ghost" onclick={remove} icon="trash" class="danger-text">{t('Hapus', 'Delete')}</Button>
    {/if}
    {#if !(editing && editing.kind === 'adjustment')}
      <button
        type="button"
        class="bd-btn bd-btn--primary bd-btn--lg save-cta"
        class:is-saved={saved}
        disabled={busy && !saved}
        aria-busy={busy && !saved ? 'true' : undefined}
        onclick={() => save()}
        data-testid="save-button"
      >
        {#if saved}
          <span class="save-mark" aria-hidden="true"><Icon name="check" size="sm" /></span>
          <span>{t('Tersimpan', 'Saved')}</span>
        {:else if busy}
          <span class="bd-spinner" aria-hidden="true"></span>
          <span>{t('Menyimpan…', 'Saving…')}</span>
        {:else}
          <Icon name="check" size="sm" />
          <span>{t('Simpan', 'Save')}{typedMinor ? ' ' + formatMoney(typedMinor, typedCur) : ''}</span>
        {/if}
      </button>
    {/if}
  {/snippet}
</Sheet>

<PickSheet bind:open={pickAccount} title={t('Dompet', 'Account')} items={accountItems} value={accountId} onpick={onAccountPicked} />
<PickSheet bind:open={pickTo} title={t('Dompet tujuan', 'To account')} items={toItems} value={toAccountId} onpick={(id) => (toAccountId = id)} />
<PickSheet bind:open={pickCategory} title={t('Kategori', 'Category')} items={catItems} value={categoryId} onpick={(id) => (categoryId = id)} search empty={t('Belum ada kategori.', 'No categories yet.')} actionLabel={t('Tambah kategori', 'Add category')} onaction={() => (addCategoryOpen = true)} />
<CategoryForm bind:open={addCategoryOpen} kind={kind === 'income' ? 'income' : 'expense'} onsaved={(id) => { if (kind !== 'transfer' && id) categoryId = id; }} />
<PickSheet bind:open={pickCurrency} title={t('Mata uang', 'Currency')} items={currencyItems} value={typedCur} onpick={(c) => (curChoice = c === accCur ? null : c)} search />

<Sheet bind:open={pickDate} title={t('Tanggal', 'Date')}>
  <div class="bd-chips" style="flex-wrap:wrap;margin-bottom:var(--space-3)">
    <button type="button" class="bd-chip" aria-pressed={date === today} onclick={() => { date = today; pickDate = false; }}>{t('Hari ini', 'Today')}</button>
    <button type="button" class="bd-chip" aria-pressed={date === addDays(today, -1)} onclick={() => { date = addDays(today, -1); pickDate = false; }}>{t('Kemarin', 'Yesterday')}</button>
  </div>
  <label class="bd-field">
    <span class="bd-label">{t('Pilih tanggal', 'Choose date')}</span>
    <input class="bd-input" type="date" value={date} max={addDays(today, 366)} onchange={(e) => { const v = (e.currentTarget as HTMLInputElement).value; if (v) { date = v; pickDate = false; } }} />
  </label>
</Sheet>

<DetailSheet
  bind:open={detail} {kind} bind:note bind:tagIds txId={editing?.id ?? draftId} bind:feeText {accCur} {typedCur} bind:rateTypedText bind:rateAccText
  {autoRateTyped} {autoRateAcc} {rateMissing}
/>

<style>
  .capture {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .capture__file {
    cursor: pointer;
    position: relative;
    overflow: hidden;
  }
  .capture__file input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
    width: 100%;
    height: 100%;
  }
  .capture__file.is-busy {
    opacity: 0.65;
  }
  .capture__msg {
    flex-basis: 100%;
    font-size: 12px;
    color: var(--color-text-muted);
  }
  .add {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .amount {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .expr {
    min-height: 1.4em;
    text-align: right;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }
  .result {
    font-size: var(--text-h2-size);
    line-height: var(--text-h2-line);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .result.muted {
    color: var(--color-text-subtle);
  }
  /* Quiet currency code instead of a bordered chip: the amount stays the hero. Still a 44px target. */
  .cur {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 2px;
    min-width: var(--bd-touch);
    min-height: var(--bd-touch);
    padding: 0 var(--space-1);
    font-size: var(--text-sm-size);
    font-weight: 600;
    letter-spacing: 0.01em;
    color: var(--color-text-muted);
    background: none;
    border: 0;
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition: color var(--bd-dur-micro) var(--bd-ease-out), background-color var(--bd-dur-micro) var(--bd-ease-out);
  }
  .cur:hover,
  .cur:active {
    color: var(--color-text);
    background: var(--color-accent-subtle);
  }
  .cur :global(.bd-icon) {
    opacity: 0.6;
  }
  .converted {
    text-align: right;
    margin-top: calc(var(--space-1) * -1);
  }
  /* Even three-up kind tabs: 1fr floors at the label's min-content width (visibly uneven columns
     below ~360px), so pin the columns to minmax(0, 1fr) with centred labels. */
  .add :global(div.bd-tabs) {
    grid-auto-columns: minmax(0, 1fr);
  }
  .add :global(div.bd-tabs) :global(button.bd-tab) {
    min-width: 0;
    text-align: center;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @media (max-width: 359px) {
    .add :global(div.bd-tabs) :global(button.bd-tab) {
      padding: 0 2px;
      font-size: var(--text-sm-size);
    }
  }
  /* Single full-width save control: press -> loading -> success tick, then the sheet closes. */
  .save-cta {
    flex: 1 1 auto;
    min-height: 52px;
    gap: var(--space-2);
    transition: background-color var(--bd-dur-ui) var(--bd-ease-out), transform var(--bd-dur-micro) var(--bd-ease-out),
      box-shadow var(--bd-dur-ui) var(--bd-ease-out);
  }
  .save-cta:active:not(:disabled) {
    transform: scale(0.985);
  }
  .save-cta.is-saved {
    background: var(--color-success-bg);
    border-color: var(--color-success);
    color: var(--color-success-text);
    /* the sheet is closing: no hover/active repaint and no second tap */
    pointer-events: none;
    animation: save-pulse 480ms var(--bd-ease-out) both;
  }
  .save-mark {
    display: inline-flex;
    animation: save-pop 420ms var(--bd-ease-emph) both;
  }
  @keyframes save-pop {
    0% {
      transform: scale(0.4);
      opacity: 0;
    }
    55% {
      transform: scale(1.18);
      opacity: 1;
    }
    100% {
      transform: scale(1);
      opacity: 1;
    }
  }
  @keyframes save-pulse {
    0% {
      box-shadow: 0 0 0 0 var(--color-success);
    }
    100% {
      box-shadow: 0 0 0 var(--space-2) transparent;
    }
  }
  :global(.danger-text) {
    color: var(--color-error-text);
  }
</style>
