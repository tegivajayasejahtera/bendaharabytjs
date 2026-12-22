<script lang="ts">
  import { onMount } from 'svelte';
  import Button from '$lib/ui/Button.svelte';
  import Badge from '$lib/ui/Badge.svelte';
  import Alert from '$lib/ui/Alert.svelte';
  import EmptyState from '$lib/ui/EmptyState.svelte';
  import Sheet from '$lib/ui/Sheet.svelte';
  import Input from '$lib/ui/Input.svelte';
  import MoneyInput from '$lib/ui/MoneyInput.svelte';
  import Select from '$lib/ui/Select.svelte';
  import Textarea from '$lib/ui/Textarea.svelte';
  import Switch from '$lib/ui/Switch.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import ModeState from '$lib/features/v3-modes/ModeState.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { formatDate } from '$lib/i18n/format';
  import {
    getInvestments, createInvestment, updateInvestment, deleteInvestment, updateTargets, refreshMarket,
    getTrades, createTrade, getDcaPlans, createDca, updateDca, deleteDca,
    type Investment, type InvestmentSummary, type InvestmentCreate, type InvestmentPatch, type InvType,
    type Trade, type TradeInput, type DcaPlan, type DcaPayload
  } from './api';
  import {
    INV_TYPE_LABEL, INV_TYPE_ORDER, PRICE_SOURCE_LABEL, UNIT_OPTIONS, DEFAULT_UNIT_BY_TYPE,
    DEFAULT_SOURCE_BY_TYPE, WEEKDAY_OPTIONS, baseCur, money, moneyField, parseMoneyField, parseDecimal,
    formatQty, priceText, formatPercent, errorText, kindLabel, invTypeLabel, priceSourceLabel, unitLabel, weekdayLabel
  } from './shared';
  import { t } from '$lib/i18n/lang.svelte';

  const readOnly = $derived(session.publicRole === 'viewer');
  const cur = $derived(baseCur());

  let items = $state<Investment[]>([]);
  let summary = $state<InvestmentSummary | null>(null);
  let targets = $state<Record<string, number>>({});
  let dca = $state<DcaPlan[]>([]);
  let loading = $state(true);
  let loadError = $state('');
  let refreshing = $state(false);
  let refreshMsg = $state<{ tone: 'success' | 'warning' | 'info' | 'error'; text: string } | null>(null);
  let targetDraft = $state<Record<string, string>>({});
  let targetsSaving = $state(false);
  let targetsError = $state('');

  function syncTargetDraft() {
    const draft: Record<string, string> = {};
    for (const typ of INV_TYPE_ORDER) {
      const v = targets[typ];
      draft[typ] = v != null && Number(v) > 0 ? String(v) : '';
    }
    targetDraft = draft;
  }

  async function load(silent = false) {
    if (!silent) {
      loading = true;
      loadError = '';
    }
    try {
      const [invRes, dcaRes] = await Promise.all([getInvestments(), getDcaPlans()]);
      items = invRes.items ?? [];
      summary = invRes.summary ?? null;
      targets = invRes.targets ?? {};
      syncTargetDraft();
      dca = dcaRes.items ?? [];
    } catch (e) {
      if (!silent) loadError = errorText(e, t('Gagal memuat investasi.', 'Investments could not be loaded.'));
      else toast(errorText(e, t('Data investasi gagal dimuat ulang.', 'Investment data could not be reloaded.')), { tone: 'error' });
    } finally {
      if (!silent) loading = false;
    }
  }

  onMount(() => {
    void load();
  });

  const totalMarket = $derived(summary?.market_value ?? 0);
  const unrealizedPct = $derived(summary && summary.cost_basis > 0 ? (summary.unrealized / summary.cost_basis) * 100 : 0);

  const groups = $derived.by(() => {
    const map = new Map<string, Investment[]>();
    for (const it of items) {
      const typ = String(it.type);
      const arr = map.get(typ);
      if (arr) arr.push(it);
      else map.set(typ, [it]);
    }
    const order: string[] = [...INV_TYPE_ORDER];
    for (const k of map.keys()) if (!order.includes(k)) order.push(k);
    return order.filter((typ) => map.has(typ)).map((typ) => {
      const list = map.get(typ) as Investment[];
      const value = list.reduce((s, x) => s + x.market_value, 0);
      const pct = totalMarket > 0 ? (value / totalMarket) * 100 : 0;
      return { type: typ, label: invTypeLabel(typ), list, value, pct, target: targets[typ] ?? null };
    });
  });

  function allocOf(it: Investment): number {
    return totalMarket > 0 ? (it.market_value / totalMarket) * 100 : 0;
  }

  function allocForType(t: string): number {
    const g = groups.find((x) => x.type === t);
    return g ? g.pct : 0;
  }

  const targetSum = $derived(INV_TYPE_ORDER.reduce((s, t) => s + (parseDecimal(targetDraft[t] ?? '') ?? 0), 0));

  async function saveTargets() {
    if (targetsSaving || readOnly) return;
    const bad: string[] = [];
    const payload: Record<string, number> = {};
    for (const typ of INV_TYPE_ORDER) {
      const raw = (targetDraft[typ] ?? '').trim();
      if (!raw) continue;
      const n = parseDecimal(raw);
      if (n === null || n < 0 || n > 100) {
        bad.push(invTypeLabel(typ));
        continue;
      }
      if (n > 0) payload[typ] = n;
    }
    if (bad.length) {
      targetsError = t('Masukkan target alokasi antara 0% dan 100% untuk ' + bad.join(', ') + '.', 'Target values for ' + bad.join(', ') + ' must be 0–100.');
      return;
    }
    const sum = Object.values(payload).reduce((s, v) => s + v, 0);
    if (sum > 100 + 1e-9) {
      targetsError = t('Total target alokasi saat ini ' + formatPercent(sum) + '. Kurangi totalnya hingga maksimal 100%.', 'Total target is at most 100% (currently ' + formatPercent(sum) + ').');
      return;
    }
    targetsSaving = true;
    targetsError = '';
    try {
      const res = await updateTargets(payload);
      targets = res.targets ?? payload;
      syncTargetDraft();
      toast(t('Target alokasi disimpan.', 'Allocation targets saved.'), { tone: 'success' });
    } catch (e) {
      targetsError = errorText(e, t('Target alokasi gagal disimpan.', 'Allocation targets could not be saved.'));
    } finally {
      targetsSaving = false;
    }
  }

  async function refreshPrices() {
    if (refreshing || readOnly) return;
    refreshing = true;
    refreshMsg = null;
    try {
      const res = await refreshMarket();
      await load(true);
      const updated = res.updated ?? 0;
      const failed = res.failed ?? 0;
      const failedSymbols = (res.items ?? []).filter((x) => !x.ok).map((x) => x.symbol).filter(Boolean);
      if (updated === 0 && failed === 0) {
        refreshMsg = { tone: 'info', text: t('Tidak ada instrumen yang menggunakan sumber harga otomatis. Harga yang diisi manual tetap sama.', 'No instruments use an automatic price source. Manual instruments were not changed.') };
      } else if (failed === 0) {
        refreshMsg = { tone: 'success', text: t('Harga diperbarui untuk ' + updated + ' instrumen.', 'Prices updated for ' + updated + ' instruments.') };
      } else if (updated === 0) {
        refreshMsg = { tone: 'error', text: t('Gagal memperbarui harga ' + failed + ' instrumen' + (failedSymbols.length ? ' (' + failedSymbols.join(', ') + ')' : '') + '. Periksa simbol dan sumber harga.', 'Failed to update ' + failed + ' instruments' + (failedSymbols.length ? ' (' + failedSymbols.join(', ') + ')' : '') + '. Check the symbols and price sources.') };
      } else {
        refreshMsg = { tone: 'warning', text: t('Harga ' + updated + ' instrumen diperbarui. Gagal memperbarui harga ' + failed + ' instrumen' + (failedSymbols.length ? ' (' + failedSymbols.join(', ') + ')' : '') + '.', updated + ' instruments updated, ' + failed + ' failed' + (failedSymbols.length ? ' (' + failedSymbols.join(', ') + ')' : '') + '.') };
      }
      toast(refreshMsg.text, { tone: refreshMsg.tone });
    } catch (e) {
      refreshMsg = { tone: 'error', text: errorText(e, t('Harga tidak dapat diperbarui.', 'Prices could not be updated.')) };
      toast(refreshMsg.text, { tone: 'error' });
    } finally {
      refreshing = false;
    }
  }

  // ------------------------------------------------------- investment sheet

  let sheetOpen = $state(false);
  let editing = $state<Investment | null>(null);
  let saving = $state(false);
  let formError = $state('');
  let errors = $state<Record<string, string>>({});
  let fType = $state('stock');
  let fSymbol = $state('');
  let fName = $state('');
  let fUnit = $state('lembar');
  let fSource = $state('yahoo');
  let fQty = $state('');
  let fAvg = $state('');
  let fBuyDate = $state(session.today);
  let fCurrent = $state('');
  let fTarget = $state('');
  let fAccount = $state('');
  let fNote = $state('');
  let initialCurrent = $state('');

  const typeOptions = $derived(INV_TYPE_ORDER.map((typ) => ({ value: typ, label: invTypeLabel(typ) })));
  const sourceOptions = $derived(Object.entries(PRICE_SOURCE_LABEL).map(([value]) => ({ value, label: priceSourceLabel(value) })));
  const unitOptions = $derived.by(() => {
    const list = [...UNIT_OPTIONS];
    if (fUnit && !list.includes(fUnit)) list.push(fUnit);
    return list.map((u) => ({ value: u, label: unitLabel(u) }));
  });
  const accountOptions = $derived.by(() => {
    const out = [{ value: '', label: t('Tidak ditautkan', 'Not linked') }];
    for (const a of ledger.accounts) {
      if (a.deleted_at || a.archived) continue;
      out.push({ value: a.id, label: a.name + ' · ' + kindLabel(a.kind) });
    }
    return out;
  });
  const sourceHelp = $derived.by(() => {
    if (fSource === 'manual') return t('Isi harga secara manual. Tombol “Perbarui harga” tidak mengubah harga ini.', 'Prices are entered manually and are not updated by the Refresh prices button.');
    if (fSource === 'coingecko') return t('Bendahara mengambil harga kripto dari CoinGecko. Masukkan ID CoinGecko di kolom Simbol, misalnya bitcoin atau ethereum.', 'Crypto prices come from CoinGecko. Fill in Symbol with the CoinGecko ID, for example bitcoin or ethereum.');
    if (fSource === 'goldapi') return t('Bendahara mengambil harga emas dan perak dari Gold API. Harga dinyatakan dalam rupiah per gram.', 'Gold/silver prices come from Gold API (price per gram in rupiah).');
    return t('Bendahara mengambil harga dari Yahoo Finance. Masukkan kode ticker di kolom Simbol, misalnya BBCA.JK.', 'Prices come from Yahoo Finance. Fill in Symbol with the ticker, for example BBCA.JK.');
  });

  function openCreate() {
    editing = null;
    fType = 'stock';
    fSymbol = '';
    fName = '';
    fUnit = 'lembar';
    fSource = 'yahoo';
    fQty = '';
    fAvg = '';
    fBuyDate = session.today;
    fCurrent = '';
    fTarget = '';
    fAccount = '';
    fNote = '';
    initialCurrent = '';
    errors = {};
    formError = '';
    sheetOpen = true;
  }

  function openEdit(it: Investment) {
    editing = it;
    fType = it.type;
    fSymbol = it.symbol;
    fName = it.name;
    fUnit = it.unit || 'unit';
    fSource = it.price_source || 'manual';
    fQty = formatQty(it.quantity);
    fAvg = moneyField(Math.round(it.avg_cost), cur);
    fBuyDate = session.today;
    fCurrent = moneyField(Math.round(it.current_price), cur);
    initialCurrent = fCurrent;
    fTarget = it.target_pct != null ? String(it.target_pct) : '';
    fAccount = it.account_id ?? '';
    fNote = it.note ?? '';
    errors = {};
    formError = '';
    sheetOpen = true;
  }

  function onTypeChange(e: Event) {
    const typ = (e.currentTarget as HTMLSelectElement).value;
    fType = typ;
    if (!editing) {
      fUnit = DEFAULT_UNIT_BY_TYPE[typ] ?? 'unit';
      fSource = DEFAULT_SOURCE_BY_TYPE[typ] ?? 'manual';
    }
  }

  function validate(): { mode: 'create'; payload: InvestmentCreate } | { mode: 'patch'; patch: InvestmentPatch } | null {
    const errs: Record<string, string> = {};
    const symbol = fSymbol.trim();
    if (!symbol) errs.symbol = t('Simbol wajib diisi.', 'Symbol is required.');
    else if (symbol.length > 40) errs.symbol = t('Simbol maksimal 40 karakter.', 'Symbol is at most 40 characters.');
    const name = fName.trim();
    if (!name) errs.name = t('Nama wajib diisi.', 'Name is required.');
    else if (name.length > 120) errs.name = t('Nama maksimal 120 karakter.', 'Name is at most 120 characters.');
    if (fNote.length > 500) errs.note = t('Catatan maksimal 500 karakter.', 'Note is at most 500 characters.');
    let target: number | null = null;
    if (fTarget.trim() !== '') {
      const targetVal = parseDecimal(fTarget);
      if (targetVal === null || targetVal < 0 || targetVal > 100) errs.target_pct = t('Masukkan target alokasi antara 0% dan 100%.', 'Target is 0–100%.');
      else target = targetVal;
    }
    let price: number | null = null;
    if (fCurrent.trim() !== '') {
      const p = parseMoneyField(fCurrent, cur);
      if (p === null || p < 0) errs.current_price = t('Masukkan harga saat ini sebesar 0 atau lebih.', 'Invalid current price.');
      else price = p;
    }
    let quantity: number | null = null;
    let avg: number | null = null;
    if (!editing) {
      quantity = parseDecimal(fQty);
      if (quantity === null || quantity <= 0) errs.quantity = t('Jumlah harus lebih dari 0.', 'Quantity must be greater than 0.');
      avg = parseMoneyField(fAvg, cur);
      if (avg === null || avg < 0) errs.avg_cost = t('Masukkan harga rata-rata sebesar 0 atau lebih.', 'Average price is required.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fBuyDate)) errs.buy_date = t('Tanggal beli wajib diisi.', 'Purchase date is required.');
    }
    errors = errs;
    if (Object.keys(errs).length) return null;
    if (editing) {
      const patch: InvestmentPatch = {
        name, symbol, unit: fUnit || 'unit', price_source: fSource, target_pct: target,
        account_id: fAccount || null, note: fNote.trim()
      };
      if (fCurrent.trim() === '' || fCurrent !== initialCurrent) patch.current_price = price;
      return { mode: 'patch', patch };
    }
    const payload: InvestmentCreate = {
      type: fType as InvType, symbol, name, unit: fUnit || 'unit', price_source: fSource,
      quantity: quantity as number, avg_cost: avg as number, buy_date: fBuyDate,
      current_price: price, target_pct: target, account_id: fAccount || null, note: fNote.trim()
    };
    return { mode: 'create', payload };
  }

  async function save() {
    if (saving) return;
    const result = validate();
    if (!result) return;
    saving = true;
    formError = '';
    try {
      if (result.mode === 'patch' && editing) {
        await updateInvestment(editing.id, result.patch);
        toast(t('Investasi diperbarui.', 'Investment updated.'), { tone: 'success' });
      } else if (result.mode === 'create') {
        await createInvestment(result.payload);
        toast(t('Investasi ditambahkan.', 'Investment added.'), { tone: 'success' });
      }
      sheetOpen = false;
      await load(true);
    } catch (e) {
      formError = errorText(e, t('Gagal menyimpan investasi.', 'Investment could not be saved.'));
    } finally {
      saving = false;
    }
  }

  let confirmOpen = $state(false);
  let deleting = $state<Investment | null>(null);

  function askDelete(it: Investment) {
    deleting = it;
    confirmOpen = true;
  }

  async function doDelete() {
    const target = deleting;
    if (!target) return;
    try {
      await deleteInvestment(target.id);
      toast(t('Investasi dihapus.', 'Investment deleted.'), { tone: 'success' });
      deleting = null;
      await load(true);
    } catch (e) {
      toast(errorText(e, t('Gagal menghapus investasi.', 'Investment could not be deleted.')), { tone: 'error' });
    }
  }

  // ------------------------------------------------------------- trades

  let tradesOpen = $state(false);
  let tradeInvId = $state('');
  let trades = $state<Trade[]>([]);
  let tradesLoading = $state(false);
  let tradesError = $state('');
  let tKind = $state('buy');
  let tDate = $state(session.today);
  let tQty = $state('');
  let tPrice = $state('');
  let tAmount = $state('');
  let tNote = $state('');
  let tradeSaving = $state(false);
  let tradeFormError = $state('');
  let tradeErrors = $state<Record<string, string>>({});

  const tradeCurrent = $derived(items.find((i) => i.id === tradeInvId) ?? null);
  const tradeKindOptions = $derived([
    { value: 'buy', label: t('Beli', 'Buy') },
    { value: 'sell', label: t('Jual', 'Sell') },
    { value: 'dividend', label: t('Dividen', 'Dividend') }
  ]);

  async function loadTrades(id: string) {
    tradesLoading = true;
    tradesError = '';
    try {
      const res = await getTrades(id);
      trades = res.items ?? [];
    } catch (e) {
      tradesError = errorText(e, t('Gagal memuat riwayat transaksi investasi.', 'Transaction history could not be loaded.'));
    } finally {
      tradesLoading = false;
    }
  }

  function openTrades(it: Investment) {
    tradeInvId = it.id;
    trades = [];
    tradesError = '';
    tKind = 'buy';
    tDate = session.today;
    tQty = '';
    tPrice = '';
    tAmount = '';
    tNote = '';
    tradeErrors = {};
    tradeFormError = '';
    tradesOpen = true;
    void loadTrades(it.id);
  }

  function tradeKindLabel(kind: string): string {
    return kind === 'buy' ? t('Beli', 'Buy') : kind === 'sell' ? t('Jual', 'Sell') : t('Dividen', 'Dividend');
  }

  function tradeBadgeTone(kind: string): 'accent' | 'warning' | 'success' {
    return kind === 'buy' ? 'accent' : kind === 'sell' ? 'warning' : 'success';
  }

  async function saveTrade() {
    if (tradeSaving || !tradeCurrent) return;
    const current = tradeCurrent;
    const errs: Record<string, string> = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tDate)) errs.date = t('Tanggal wajib diisi.', 'Date is required.');
    if (tNote.length > 500) errs.note = t('Catatan maksimal 500 karakter.', 'Note is at most 500 characters.');
    const kind = tKind as TradeInput['kind'];
    let payload: TradeInput | null = null;
    if (kind === 'dividend') {
      const amount = parseMoneyField(tAmount, cur);
      if (amount === null || amount < 1) errs.amount = t('Nominal dividen wajib diisi.', 'Dividend amount is required.');
      else payload = { kind, date: tDate, amount, note: tNote.trim() };
    } else {
      const qty = parseDecimal(tQty);
      if (qty === null || qty <= 0) errs.quantity = t('Jumlah harus lebih dari 0.', 'Quantity must be greater than 0.');
      else if (kind === 'sell' && qty > current.quantity + 1e-9) errs.quantity = t('Jumlah yang dijual melebihi jumlah yang dimiliki (' + formatQty(current.quantity) + ' ' + current.unit + ').', 'Sell quantity exceeds holdings (' + formatQty(current.quantity) + ' ' + current.unit + ').');
      const price = parseMoneyField(tPrice, cur);
      if (price === null || price < 0) errs.price = t('Masukkan harga sebesar 0 atau lebih.', 'Price is required.');
      else if (qty !== null && qty > 0) payload = { kind, date: tDate, quantity: qty, price, note: tNote.trim() };
    }
    tradeErrors = errs;
    if (Object.keys(errs).length || !payload) return;
    tradeSaving = true;
    tradeFormError = '';
    try {
      await createTrade(tradeInvId, payload);
      toast(t(tradeKindLabel(kind) + ' dicatat.', tradeKindLabel(kind) + ' recorded.'), { tone: 'success' });
      tQty = '';
      tPrice = '';
      tAmount = '';
      tNote = '';
      tradeErrors = {};
      await Promise.all([loadTrades(tradeInvId), load(true)]);
    } catch (e) {
      tradeFormError = errorText(e, t('Transaksi investasi gagal disimpan.', 'Investment transaction could not be saved.'));
    } finally {
      tradeSaving = false;
    }
  }

  // ---------------------------------------------------------------- DCA

  let dcaSheetOpen = $state(false);
  let dcaEditing = $state<DcaPlan | null>(null);
  let dcaSaving = $state(false);
  let dcaFormError = $state('');
  let dcaErrors = $state<Record<string, string>>({});
  let dName = $state('');
  let dAmount = $state('');
  let dFreq = $state('monthly');
  let dDay = $state('1');
  let dWeekday = $state('1');
  let dInv = $state('');
  let dActive = $state(true);
  let dNote = $state('');
  let dcaBusyId = $state('');
  let dcaConfirmOpen = $state(false);
  let dcaDeleting = $state<DcaPlan | null>(null);

  const dayOptions = $derived(Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: t('Tanggal ' + (i + 1), 'Day ' + (i + 1)) })));
  const freqOptions = $derived([
    { value: 'monthly', label: t('Bulanan', 'Monthly') },
    { value: 'weekly', label: t('Mingguan', 'Weekly') }
  ]);
  const weekdayOptions = $derived(WEEKDAY_OPTIONS.map((w) => ({ value: w.value, label: weekdayLabel(w.value) })));
  const invOptions = $derived.by(() => {
    const out = [{ value: '', label: t('Tidak ditautkan ke investasi', 'Not linked to an investment') }];
    for (const it of items) out.push({ value: it.id, label: it.symbol + ' · ' + it.name });
    if (dInv && !out.some((o) => o.value === dInv)) out.push({ value: dInv, label: t('Investasi lain', 'Other investment') });
    return out;
  });

  function dcaSchedule(p: DcaPlan): string {
    if (p.frequency === 'weekly') {
      const w = WEEKDAY_OPTIONS.find((x) => x.value === String(p.weekday ?? 1));
      return t('Setiap ' + (w?.label ?? 'Senin'), 'Every ' + weekdayLabel(w?.value ?? '1'));
    }
    return t('Setiap tanggal ' + (p.day_of_month ?? 1), 'Every day ' + (p.day_of_month ?? 1));
  }

  function openDcaCreate() {
    dcaEditing = null;
    dName = '';
    dAmount = '';
    dFreq = 'monthly';
    dDay = '1';
    dWeekday = '1';
    dInv = '';
    dActive = true;
    dNote = '';
    dcaErrors = {};
    dcaFormError = '';
    dcaSheetOpen = true;
  }

  function openDcaEdit(p: DcaPlan) {
    dcaEditing = p;
    dName = p.name;
    dAmount = moneyField(p.amount, cur);
    dFreq = p.frequency === 'weekly' ? 'weekly' : 'monthly';
    dDay = String(p.day_of_month ?? 1);
    dWeekday = String(p.weekday ?? 1);
    dInv = p.investment_id && items.some((i) => i.id === p.investment_id) ? p.investment_id : '';
    dActive = p.active;
    dNote = p.note ?? '';
    dcaErrors = {};
    dcaFormError = '';
    dcaSheetOpen = true;
  }

  async function saveDca() {
    if (dcaSaving) return;
    const errs: Record<string, string> = {};
    const name = dName.trim();
    if (!name) errs.name = t('Nama rencana wajib diisi.', 'Plan name is required.');
    else if (name.length > 120) errs.name = t('Nama maksimal 120 karakter.', 'Name is at most 120 characters.');
    const amount = parseMoneyField(dAmount, cur);
    if (amount === null || amount < 1) errs.amount = t('Masukkan nominal minimal Rp 1.', 'Amount is required and at least Rp 1.');
    if (dNote.length > 300) errs.note = t('Catatan maksimal 300 karakter.', 'Note is at most 300 characters.');
    const monthly = dFreq !== 'weekly';
    let day: number | null = null;
    let weekday: number | null = null;
    if (monthly) {
      day = Number(dDay);
      if (!Number.isInteger(day) || day < 1 || day > 31) errs.day = t('Pilih tanggal antara 1 dan 31.', 'Day is 1–31.');
    } else {
      weekday = Number(dWeekday);
      if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) errs.weekday = t('Pilih hari.', 'Choose a day.');
    }
    dcaErrors = errs;
    if (Object.keys(errs).length) return;
    const payload: DcaPayload = {
      name, amount: amount as number, frequency: monthly ? 'monthly' : 'weekly',
      day_of_month: monthly ? day : null, weekday: monthly ? null : weekday,
      investment_id: dInv || null, active: dActive, note: dNote.trim()
    };
    dcaSaving = true;
    dcaFormError = '';
    try {
      if (dcaEditing) {
        await updateDca(dcaEditing.id, payload);
        toast(t('Rencana DCA diperbarui.', 'DCA plan updated.'), { tone: 'success' });
      } else {
        await createDca(payload);
        toast(t('Rencana DCA ditambahkan.', 'DCA plan added.'), { tone: 'success' });
      }
      dcaSheetOpen = false;
      await load(true);
    } catch (e) {
      dcaFormError = errorText(e, t('Gagal menyimpan rencana DCA.', 'DCA plan could not be saved.'));
    } finally {
      dcaSaving = false;
    }
  }

  async function toggleDca(p: DcaPlan, checked: boolean) {
    if (dcaBusyId) return;
    dcaBusyId = p.id;
    try {
      await updateDca(p.id, { active: checked });
      toast(checked ? t('Rencana DCA diaktifkan.', 'DCA plan enabled.') : t('Rencana DCA dinonaktifkan.', 'DCA plan disabled.'), { tone: 'success' });
      await load(true);
    } catch (e) {
      toast(errorText(e, t('Status rencana DCA gagal diubah.', 'DCA plan status could not be changed.')), { tone: 'error' });
      await load(true);
    } finally {
      dcaBusyId = '';
    }
  }

  function askDeleteDca(p: DcaPlan) {
    dcaDeleting = p;
    dcaConfirmOpen = true;
  }

  async function doDeleteDca() {
    const target = dcaDeleting;
    if (!target) return;
    try {
      await deleteDca(target.id);
      toast(t('Rencana DCA dihapus.', 'DCA plan deleted.'), { tone: 'success' });
      dcaDeleting = null;
      await load(true);
    } catch (e) {
      toast(errorText(e, t('Gagal menghapus rencana DCA.', 'DCA plan could not be deleted.')), { tone: 'error' });
    }
  }
</script>

<div class="vw-stack">
  <div class="vw-kpis">
    <div class="v3-card vw-kpi">
      <span class="vw-kpi__label">{t('Nilai pasar', 'Market value')}</span>
      <strong class="vw-kpi__num bd-num">{money(summary?.market_value ?? 0)}</strong>
      <span class="vw-kpi__sub">{t(items.length + ' instrumen', items.length + ' instruments')}</span>
    </div>
    <div class="v3-card vw-kpi">
      <span class="vw-kpi__label">{t('Modal', 'Cost basis')}</span>
      <strong class="vw-kpi__num bd-num">{money(summary?.cost_basis ?? 0)}</strong>
      <span class="vw-kpi__sub">{t('Harga rata-rata × jumlah', 'Average price × quantity')}</span>
    </div>
    <div class="v3-card vw-kpi">
      <span class="vw-kpi__label">{t('Untung/rugi belum terealisasi', 'Unrealized')}</span>
      <strong class="vw-kpi__num bd-num" class:vw-kpi__num--in={(summary?.unrealized ?? 0) > 0} class:vw-kpi__num--out={(summary?.unrealized ?? 0) < 0}>
        {(summary?.unrealized ?? 0) > 0 ? '+' : ''}{money(summary?.unrealized ?? 0)}
      </strong>
      <span class="vw-kpi__sub">{(summary?.unrealized ?? 0) > 0 ? '+' : ''}{formatPercent(unrealizedPct)} {t('dari modal', 'of cost basis')}</span>
    </div>
    <div class="v3-card vw-kpi">
      <span class="vw-kpi__label">{t('Dividen bulan ini', 'Dividends this month')}</span>
      <strong class="vw-kpi__num bd-num">{money(summary?.monthly_dividends ?? 0)}</strong>
      <span class="vw-kpi__sub">{t('Total', 'Total')} {money(summary?.total_dividends ?? 0)}</span>
    </div>
  </div>

  <div class="vw-sechead">
    <p class="v3-hint">{t('Pantau portofolio saham, reksa dana, obligasi, kripto, dan logam mulia. Bendahara menghitung alokasi dari nilai pasar tiap jenis investasi.', 'Track your stock, mutual fund, bond, crypto, and precious metal portfolio. Allocation is calculated from the market value of each type.')}</p>
    <div class="v3-actions">
      <Button variant="secondary" icon="refresh" loading={refreshing} disabled={readOnly || refreshing} onclick={refreshPrices}>
        {refreshing ? t('Memperbarui…', 'Refreshing…') : t('Perbarui harga', 'Refresh prices')}
      </Button>
      {#if !readOnly}
        <Button variant="primary" icon="plus" onclick={openCreate}>{t('Tambah investasi', 'Add investment')}</Button>
      {/if}
    </div>
  </div>

  {#if refreshMsg}
    <Alert tone={refreshMsg.tone} onclose={() => (refreshMsg = null)}>{refreshMsg.text}</Alert>
  {/if}

  <ModeState loading={loading} error={loadError} onretry={() => load()} label={t('Memuat investasi…', 'Loading investments…')} />

  {#if !loading && !loadError}
    {#if items.length === 0}
      <EmptyState
        icon="trending-up"
        title={t('Belum ada investasi', 'No investments yet')}
        body={t('Tambahkan saham, reksa dana, kripto, atau emas untuk memantau nilai pasar dan alokasinya.', 'Add stocks, mutual funds, crypto, or gold to track market value and allocation.')}
        actionLabel={readOnly ? undefined : t('Tambah investasi', 'Add investment')}
        onaction={readOnly ? undefined : openCreate}
      />
    {:else}
      {#each groups as g (g.type)}
        <section class="v3-card v3-card--pad vw-group" aria-label={t('Kelompok investasi ' + g.label, 'Investment group ' + g.label)}>
          <div class="vw-group__head">
            <h2 class="vw-group__title">{g.label} <Badge tone="neutral">{t(g.list.length + ' instrumen', g.list.length + ' instruments')}</Badge></h2>
            <span class="vw-group__meta">{money(g.value)}</span>
          </div>
          <div class="vw-alloc">
            <div class="vw-alloc__head">
              <span>{t('Alokasi', 'Allocation')} {formatPercent(g.pct)}</span>
              <span>{t('Target', 'Target')} {g.target != null && g.target > 0 ? formatPercent(g.target) : '—'}</span>
            </div>
            <div class="vw-alloc__track" role="img" aria-label={t('Alokasi ' + g.label + ' ' + formatPercent(g.pct) + ', target ' + (g.target ?? 0) + ' persen', 'Allocation ' + g.label + ' ' + formatPercent(g.pct) + ', target ' + (g.target ?? 0) + ' percent')}>
              <span class="vw-alloc__fill" style={'width:' + Math.max(0, Math.min(100, g.pct)) + '%'}></span>
              {#if g.target != null && g.target > 0}
                <span class="vw-alloc__target" style={'left:' + Math.max(0, Math.min(100, g.target)) + '%'}></span>
              {/if}
            </div>
          </div>
          <div class="vw-invlist">
            {#each g.list as it (it.id)}
              <article class="vw-inv">
                <div class="vw-inv__head">
                  <div style="min-width:0">
                    <span class="vw-inv__sym">
                      <span class="vw-inv__code">{it.symbol}</span>
                      <Badge tone="neutral">{priceSourceLabel(it.price_source)}</Badge>
                      {#if it.target_pct != null}<Badge tone="accent">{t('Target', 'Target')} {formatPercent(it.target_pct)}</Badge>{/if}
                    </span>
                    <span class="vw-inv__name">{it.name} · {t('satuan', 'unit')} {unitLabel(it.unit)}</span>
                  </div>
                  <span class="vw-group__meta">{money(it.market_value)}</span>
                </div>
                <div class="vw-inv__grid">
                  <div class="vw-metric">
                    <span class="vw-metric__label">{t('Jumlah', 'Quantity')}</span>
                    <span class="vw-metric__value">{formatQty(it.quantity)} {unitLabel(it.unit)}</span>
                  </div>
                  <div class="vw-metric">
                    <span class="vw-metric__label">{t('Harga rata-rata', 'Average price')}</span>
                    <span class="vw-metric__value">{priceText(it.avg_cost, cur)}</span>
                  </div>
                  <div class="vw-metric">
                    <span class="vw-metric__label">{t('Harga saat ini', 'Current price')}</span>
                    <span class="vw-metric__value">{priceText(it.current_price, cur)}</span>
                  </div>
                  <div class="vw-metric">
                    <span class="vw-metric__label">{t('Nilai pasar', 'Market value')}</span>
                    <span class="vw-metric__value">{money(it.market_value)}</span>
                  </div>
                  <div class="vw-metric">
                    <span class="vw-metric__label">{t('Untung/rugi belum terealisasi', 'Unrealized')}</span>
                    <span class="vw-metric__value" class:vw-metric__value--in={it.unrealized > 0} class:vw-metric__value--out={it.unrealized < 0}>
                      {it.unrealized > 0 ? '+' : ''}{money(it.unrealized)} ({it.unrealized > 0 ? '+' : ''}{formatPercent(it.unrealized_pct)})
                    </span>
                  </div>
                  <div class="vw-metric">
                    <span class="vw-metric__label">{t('Alokasi portofolio', 'Portfolio allocation')}</span>
                    <span class="vw-metric__value">{formatPercent(allocOf(it))}</span>
                  </div>
                </div>
                {#if it.target_pct != null}
                  <div class="vw-alloc">
                    <div class="vw-alloc__head">
                      <span>{t('Alokasi', 'Allocation')} {formatPercent(allocOf(it))}</span>
                      <span>{t('Target instrumen', 'Item target')} {formatPercent(it.target_pct)}</span>
                    </div>
                    <div class="vw-alloc__track" role="img" aria-label={t('Alokasi ' + it.symbol + ' ' + formatPercent(allocOf(it)) + ', target ' + formatPercent(it.target_pct), 'Allocation ' + it.symbol + ' ' + formatPercent(allocOf(it)) + ', target ' + formatPercent(it.target_pct))}>
                      <span class="vw-alloc__fill" style={'width:' + Math.max(0, Math.min(100, allocOf(it))) + '%'}></span>
                      <span class="vw-alloc__target" style={'left:' + Math.max(0, Math.min(100, it.target_pct)) + '%'}></span>
                    </div>
                  </div>
                {/if}
                {#if it.note}<p class="v3-note">{it.note}</p>{/if}
                <div class="v3-actions">
                  <Button variant="secondary" size="sm" icon="arrow-right-left" onclick={() => openTrades(it)}>{t('Transaksi', 'Transactions')} ({it.trades_count})</Button>
                  {#if !readOnly}
                    <span class="bd-spacer"></span>
                    <Button variant="ghost" size="sm" icon="edit" onclick={() => openEdit(it)} aria-label={t('Ubah ' + it.symbol, 'Edit ' + it.symbol)}>{t('Ubah', 'Edit')}</Button>
                    <Button variant="ghost" size="sm" icon="trash" onclick={() => askDelete(it)} aria-label={t('Hapus ' + it.symbol, 'Delete ' + it.symbol)}>{t('Hapus', 'Delete')}</Button>
                  {/if}
                </div>
              </article>
            {/each}
          </div>
        </section>
      {/each}
    {/if}

    <section class="v3-card v3-card--pad vw-section" aria-label={t('Target alokasi', 'Allocation targets')}>
      <div class="vw-sechead">
        <h2 class="v3-sectitle v3-sectitle--sm">{t('Target alokasi', 'Allocation targets')}</h2>
        <span class="v3-note">{t('Total target maksimal 100%', 'Total target is at most 100%')}</span>
      </div>
      <p class="v3-hint">{t('Isi persentase target untuk tiap jenis investasi. Biarkan kolom kosong jika tidak ada target untuk jenis tersebut. Garis penanda pada batang alokasi menunjukkan posisi target.', 'Enter a target percentage for each investment type. Leave blank for types without a target. The dark line on the allocation bar marks the target position.')}</p>
      <div class="vw-targetgrid">
        {#each INV_TYPE_ORDER as typ (typ)}
          <Input
            label={invTypeLabel(typ) + ' · ' + t('alokasi saat ini', 'now') + ' ' + formatPercent(allocForType(typ))}
            inputmode="decimal"
            placeholder="0"
            disabled={readOnly || targetsSaving}
            bind:value={targetDraft[typ]}
          />
        {/each}
      </div>
      <div class="vw-targettotal" class:vw-targettotal--over={targetSum > 100}>
        <span>{t('Total target', 'Total target')}: {formatPercent(targetSum)} / 100%</span>
        {#if !readOnly}
          <Button variant="secondary" icon="target" loading={targetsSaving} disabled={targetsSaving || targetSum > 100} onclick={saveTargets}>{t('Simpan target', 'Save targets')}</Button>
        {/if}
      </div>
      {#if targetsError}
        <Alert tone="error" onclose={() => (targetsError = '')}>{targetsError}</Alert>
      {/if}
    </section>

    <section class="v3-card v3-card--pad vw-section" aria-label={t('Rencana DCA', 'DCA plans')}>
      <div class="vw-sechead">
        <div>
          <h2 class="v3-sectitle v3-sectitle--sm">{t('Rencana DCA', 'DCA plans')}</h2>
          <p class="v3-note">{t('Rencanakan pembelian berkala (dollar-cost averaging) untuk berinvestasi secara rutin.', 'Recurring buying routines (dollar-cost averaging) to keep your investing disciplined.')}</p>
        </div>
        {#if !readOnly}
          <Button variant="secondary" icon="plus" onclick={openDcaCreate}>{t('Tambah rencana', 'Add plan')}</Button>
        {/if}
      </div>
      {#if dca.length === 0}
        <p class="v3-quiet">{t('Belum ada rencana DCA. Tambahkan rencana pembelian mingguan atau bulanan.', 'No DCA plans yet. Add a weekly or monthly recurring buy plan.')}</p>
      {:else}
        {#each dca as p (p.id)}
          <div class="vw-dca">
            <div class="vw-dca__main">
              <div class="vw-stack" style="gap:2px;min-width:0">
                <span class="v3-li__title">{p.name}</span>
                <span class="v3-li__sub">
                  {money(p.amount)} · {dcaSchedule(p)}
                  {#if p.investment_symbol || p.investment_name} · {p.investment_symbol ?? ''} {p.investment_name ?? ''}{:else if p.investment_id} · {t('investasi tidak ditemukan', 'investment not found')}{/if}
                </span>
                {#if p.note}<span class="v3-note">{p.note}</span>{/if}
              </div>
              <div class="vw-dca__actions">
                <Badge tone={p.active ? 'success' : 'neutral'}>{p.active ? t('Aktif', 'Active') : t('Nonaktif', 'Inactive')}</Badge>
                <Switch
                  checked={p.active}
                  label={t('Status aktif rencana ' + p.name, 'Enable plan ' + p.name)}
                  hideLabel
                  disabled={readOnly || dcaBusyId === p.id}
                  onchange={(e) => toggleDca(p, (e.currentTarget as HTMLInputElement).checked)}
                />
              </div>
            </div>
            {#if !readOnly}
              <div class="v3-actions">
                <Button variant="ghost" size="sm" icon="edit" onclick={() => openDcaEdit(p)} aria-label={t('Ubah rencana ' + p.name, 'Edit plan ' + p.name)}>{t('Ubah', 'Edit')}</Button>
                <Button variant="ghost" size="sm" icon="trash" onclick={() => askDeleteDca(p)} aria-label={t('Hapus rencana ' + p.name, 'Delete plan ' + p.name)}>{t('Hapus', 'Delete')}</Button>
              </div>
            {/if}
          </div>
        {/each}
      {/if}
    </section>
  {/if}
</div>

<Sheet bind:open={sheetOpen} title={editing ? t('Ubah investasi ' + editing.symbol, 'Edit investment ' + editing.symbol) : t('Tambah investasi', 'Add investment')} onclose={() => { formError = ''; errors = {}; }}>
  <form class="v3-sheet-form" onsubmit={(e) => { e.preventDefault(); void save(); }}>
    {#if formError}
      <Alert tone="error">{formError}</Alert>
    {/if}
    {#if editing}
      <div class="v3-card v3-card--soft" style="gap:var(--space-2)">
        <span class="v3-note">{t('Posisi saat ini', 'Current position')}</span>
        <div class="v3-kv"><span>{t('Jenis', 'Type')}</span><span>{invTypeLabel(editing.type)}</span></div>
        <div class="v3-kv"><span>{t('Jumlah', 'Quantity')}</span><span>{formatQty(editing.quantity)} {unitLabel(editing.unit)}</span></div>
        <div class="v3-kv"><span>{t('Harga rata-rata', 'Average price')}</span><span>{priceText(editing.avg_cost, cur)}</span></div>
        <p class="v3-note">{t('Untuk mengubah jumlah dan harga rata-rata, catat transaksi Beli atau Jual.', 'Quantity and average price are changed through Buy or Sell transactions.')}</p>
        <Select label={t('Satuan', 'Unit')} bind:value={fUnit} options={unitOptions} error={errors.unit} />
      </div>
    {:else}
      <div class="v3-fields v3-fields--row">
        <Select label={t('Jenis investasi', 'Investment type')} value={fType} options={typeOptions} onchange={onTypeChange} />
        <Select label={t('Satuan', 'Unit')} bind:value={fUnit} options={unitOptions} error={errors.unit} />
      </div>
    {/if}
    <div class="v3-fields v3-fields--row">
      <Input label={t('Simbol', 'Symbol')} bind:value={fSymbol} maxlength={40} required error={errors.symbol} placeholder={fType === 'crypto' ? 'bitcoin' : fType === 'gold' ? 'XAU' : 'BBCA.JK'} />
      <Input label={t('Nama', 'Name')} bind:value={fName} maxlength={120} required error={errors.name} placeholder={t('Contoh: Bank Central Asia', 'Example: Bank Central Asia')} />
    </div>
    {#if !editing}
      <div class="v3-fields v3-fields--row">
        <Input label={t('Jumlah', 'Quantity')} inputmode="decimal" bind:value={fQty} required error={errors.quantity} placeholder="0" />
        <MoneyInput label={t('Harga rata-rata (per satuan)', 'Average price (per unit)')} bind:value={fAvg} currency={cur} required error={errors.avg_cost} />
      </div>
      <Input label={t('Tanggal beli', 'Purchase date')} type="date" bind:value={fBuyDate} required error={errors.buy_date} />
    {/if}
    <div class="v3-fields v3-fields--row">
      <Select label={t('Sumber harga', 'Price source')} bind:value={fSource} options={sourceOptions} help={sourceHelp} />
      <MoneyInput label={t('Harga saat ini (opsional)', 'Current price (optional)')} bind:value={fCurrent} currency={cur} error={errors.current_price} help={t('Jika kosong, Bendahara memakai harga rata-rata.', 'Leave blank to use the average price.')} />
    </div>
    <div class="v3-fields v3-fields--row">
      <Input label={t('Target alokasi (%)', 'Allocation target (%)')} inputmode="decimal" bind:value={fTarget} error={errors.target_pct} placeholder={t('Opsional', 'Optional')} />
      <Select label={t('Dompet terkait (opsional)', 'Related wallet (optional)')} bind:value={fAccount} options={accountOptions} />
    </div>
    <Textarea label={t('Catatan', 'Note')} bind:value={fNote} rows={2} maxlength={500} error={errors.note} placeholder={t('Strategi, alasan beli, atau catatan lain.', 'Strategy, reason for buying, or other notes.')} />  </form>

    {#snippet footer()}
      <Button variant="ghost" onclick={() => (sheetOpen = false)} disabled={saving}>{t('Batal', 'Cancel')}</Button>
      <span class="bd-spacer"></span>
      <Button variant="primary" loading={saving} disabled={saving} onclick={save}>{editing ? t('Simpan perubahan', 'Save changes') : t('Simpan investasi', 'Save investment')}</Button>
    {/snippet}
</Sheet>

<Sheet bind:open={tradesOpen} title={tradeCurrent ? t('Transaksi ' + tradeCurrent.symbol, 'Transactions ' + tradeCurrent.symbol) : t('Transaksi investasi', 'Investment transactions')} onclose={() => { tradeFormError = ''; tradeErrors = {}; }}>
  <div class="v3-sheet-form">
    {#if tradeCurrent}
      <div class="vw-position">
        <div class="vw-metric"><span class="vw-metric__label">{t('Jumlah', 'Quantity')}</span><span class="vw-metric__value">{formatQty(tradeCurrent.quantity)} {unitLabel(tradeCurrent.unit)}</span></div>
        <div class="vw-metric"><span class="vw-metric__label">{t('Harga rata-rata', 'Average price')}</span><span class="vw-metric__value">{priceText(tradeCurrent.avg_cost, cur)}</span></div>
        <div class="vw-metric"><span class="vw-metric__label">{t('Harga saat ini', 'Current price')}</span><span class="vw-metric__value">{priceText(tradeCurrent.current_price, cur)}</span></div>
        <div class="vw-metric"><span class="vw-metric__label">{t('Nilai pasar', 'Market value')}</span><span class="vw-metric__value">{money(tradeCurrent.market_value)}</span></div>
      </div>
    {/if}
    <section class="vw-stack" aria-label={t('Riwayat transaksi investasi', 'Investment transaction history')}>
      <h3 class="v3-sectitle v3-sectitle--sm">{t('Riwayat transaksi', 'Transaction history')}</h3>
      {#if tradesLoading}
        <p class="v3-quiet">{t('Memuat transaksi…', 'Loading transactions…')}</p>
      {:else if tradesError}
        <Alert tone="error">{tradesError}</Alert>
      {:else if trades.length === 0}
        <p class="v3-quiet">{t('Belum ada transaksi untuk instrumen ini.', 'No transactions for this instrument yet.')}</p>
      {:else}
        {#each trades as tr (tr.id)}
          <div class="vw-trade">
            <div class="v3-stack" style="gap:2px;min-width:0;display:flex;flex-direction:column">
              <span class="v3-row" style="gap:var(--space-2)">
                <Badge tone={tradeBadgeTone(tr.kind)}>{tradeKindLabel(tr.kind)}</Badge>
                <span class="v3-note">{formatDate(tr.date)}</span>
              </span>
              {#if tr.kind !== 'dividend'}
                <span class="vw-sub" style="margin-top:0">{formatQty(tr.quantity)} {tradeCurrent?.unit ? unitLabel(tradeCurrent.unit) : ''} × {priceText(tr.price, cur)}</span>
              {/if}
              {#if tr.note}<span class="v3-note">{tr.note}</span>{/if}
            </div>
            <div class="vw-trade__side">
              <span class="v3-amount">{money(tr.amount)}</span>
            </div>
          </div>
        {/each}
      {/if}
    </section>
    {#if !readOnly}
      <section class="v3-sheet-sec" aria-label={t('Catat transaksi investasi', 'Record investment transaction')}>
        <h3 class="v3-sheet-sec__title">{t('Catat transaksi', 'Record transaction')}</h3>
        {#if tradeFormError}
          <Alert tone="error">{tradeFormError}</Alert>
        {/if}
        <div class="v3-fields v3-fields--row">
          <Select label={t('Jenis transaksi', 'Transaction type')} bind:value={tKind} options={tradeKindOptions} />
          <Input label={t('Tanggal', 'Date')} type="date" bind:value={tDate} required error={tradeErrors.date} />
        </div>
        {#if tKind === 'dividend'}
          <MoneyInput label={t('Nominal dividen', 'Dividend amount')} bind:value={tAmount} currency={cur} required error={tradeErrors.amount} />
        {:else}
          <div class="v3-fields v3-fields--row">
            <Input label={t('Jumlah', 'Quantity')} inputmode="decimal" bind:value={tQty} required error={tradeErrors.quantity} placeholder="0" />
            <MoneyInput label={t('Harga per satuan', 'Price per unit')} bind:value={tPrice} currency={cur} required error={tradeErrors.price} />
          </div>
        {/if}
        <Input label={t('Catatan (opsional)', 'Note (optional)')} bind:value={tNote} maxlength={500} error={tradeErrors.note} placeholder={t('Misalnya: beli berkala bulan ini', 'E.g. this month\'s recurring buy')} />
        <div class="v3-actions">
          <Button variant="primary" loading={tradeSaving} disabled={tradeSaving} onclick={saveTrade}>{t('Simpan transaksi', 'Save transaction')}</Button>
        </div>
      </section>
    {/if}
  </div>
</Sheet>

<Sheet bind:open={dcaSheetOpen} title={dcaEditing ? t('Ubah rencana DCA', 'Edit DCA plan') : t('Tambah rencana DCA', 'Add DCA plan')} onclose={() => { dcaFormError = ''; dcaErrors = {}; }}>
  <form class="v3-sheet-form" onsubmit={(e) => { e.preventDefault(); void saveDca(); }}>
    {#if dcaFormError}
      <Alert tone="error">{dcaFormError}</Alert>
    {/if}
    <Input label={t('Nama rencana', 'Plan name')} bind:value={dName} maxlength={120} required error={dcaErrors.name} placeholder={t('Contoh: DCA bulanan saham', 'Example: Monthly stock DCA')} />
    <MoneyInput label={t('Nominal per pembelian', 'Amount per purchase')} bind:value={dAmount} currency={cur} required error={dcaErrors.amount} />
    <div class="v3-fields v3-fields--row">
      <Select label={t('Frekuensi', 'Frequency')} bind:value={dFreq} options={freqOptions} />
      {#if dFreq === 'weekly'}
        <Select label={t('Hari', 'Day')} bind:value={dWeekday} options={weekdayOptions} error={dcaErrors.weekday} />
      {:else}
        <Select label={t('Tanggal', 'Date')} bind:value={dDay} options={dayOptions} error={dcaErrors.day} />
      {/if}
    </div>
    <Select label={t('Investasi tujuan (opsional)', 'Target investment (optional)')} bind:value={dInv} options={invOptions} />
    <Switch bind:checked={dActive} label={t('Rencana aktif', 'Active plan')} help={t('Rencana nonaktif tidak berjalan. Bendahara tetap menyimpan rencana itu.', 'Inactive plans stay saved but are not run.')} />
    <Textarea label={t('Catatan', 'Note')} bind:value={dNote} rows={2} maxlength={300} error={dcaErrors.note} />  </form>

    {#snippet footer()}
      <Button variant="ghost" onclick={() => (dcaSheetOpen = false)} disabled={dcaSaving}>{t('Batal', 'Cancel')}</Button>
      <span class="bd-spacer"></span>
      <Button variant="primary" loading={dcaSaving} disabled={dcaSaving} onclick={saveDca}>{dcaEditing ? t('Simpan perubahan', 'Save changes') : t('Simpan rencana', 'Save plan')}</Button>
    {/snippet}
</Sheet>

<ConfirmDialog
  bind:open={confirmOpen}
  title={t('Hapus investasi?', 'Delete investment?')}
  message={deleting ? t('Bendahara akan menghapus investasi ' + deleting.symbol + ' dan seluruh riwayat transaksinya.', 'The investment ' + deleting.symbol + ' and its entire transaction history will be deleted.') : ''}
  confirmLabel={t('Hapus investasi', 'Delete')}
  danger
  onconfirm={doDelete}
  oncancel={() => (deleting = null)}
/>

<ConfirmDialog
  bind:open={dcaConfirmOpen}
  title={t('Hapus rencana DCA?', 'Delete DCA plan?')}
  message={dcaDeleting ? t('Bendahara akan menghapus rencana "' + dcaDeleting.name + '".', 'The plan "' + dcaDeleting.name + '" will be deleted.') : ''}
  confirmLabel={t('Hapus rencana DCA', 'Delete')}
  danger
  onconfirm={doDeleteDca}
  oncancel={() => (dcaDeleting = null)}
/>
