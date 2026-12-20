// UI state (SPEC §7.3): month cursor, add sheet, toasts, nav direction, open dialogs, keyboard, connectivity.
import { page } from '$app/state';
import { goto } from '$app/navigation';
import { base } from '$app/paths';
import type { Snippet } from 'svelte';
import { session } from './session.svelte';
import { prevMonth, nextMonth } from '$domain/date.js';
import type { TxKind } from '$lib/api/types';
import type { NavDir } from '$lib/motion/transitions';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';
export interface ToastAction { label: string; run: () => void }
export interface Toast { id: number; msg: string; tone: ToastTone; action?: ToastAction; duration: number }

export interface AddSheetState {
  open: boolean;
  mode: 'new' | 'edit';
  txId?: string;
  kind?: TxKind;
  fromAccountId?: string;
  toAccountId?: string;
  /** Prefill from another transaction (repeat last) or conflict "mine" data. */
  prefill?: Record<string, unknown>;
  /** Features can ask for a specific context (e.g. pay a bill). */
  token: number;
}

export interface HeaderOverride { title: string; back?: string; actions?: Snippet }

let toastSeq = 1;
let addSeq = 1;

class UI {
  addSheet = $state<AddSheetState>({ open: false, mode: 'new', token: 0 });
  toasts = $state<Toast[]>([]);
  navDir = $state<NavDir>('none');
  monthDir = $state<'forward' | 'back' | 'none'>('none');
  dialogsOpen = $state(0);
  keyboardOpen = $state(false);
  online = $state(true);
  header = $state.raw<HeaderOverride | null>(null);
  /** Number of in-app navigations so far (used to decide history.back vs parent route). */
  navCount = $state(0);

  /** Selected month from ?m=YYYY-MM, default current month. */
  get month(): string {
    const m = page.url.searchParams.get('m');
    return m && /^\d{4}-\d{2}$/.test(m) ? m : session.currentMonth;
  }
  get prevMonth() {
    return prevMonth(this.month);
  }
  get nextMonth() {
    return nextMonth(this.month);
  }

  setMonth(m: string) {
    this.monthDir = m > this.month ? 'forward' : m < this.month ? 'back' : 'none';
    const u = new URL(page.url);
    if (m === session.currentMonth) u.searchParams.delete('m');
    else u.searchParams.set('m', m);
    void goto(base + u.pathname.slice(base.length) + u.search, { replaceState: true, keepFocus: true, noScroll: true });
  }

  openAdd(opts: Partial<Omit<AddSheetState, 'open' | 'token'>> = {}) {
    this.addSheet = { mode: 'new', ...opts, open: true, token: addSeq++ };
  }
  closeAdd() {
    this.addSheet = { ...this.addSheet, open: false };
  }

  toast(msg: string, opts: { tone?: ToastTone; action?: ToastAction; duration?: number } = {}): number {
    const t: Toast = { id: toastSeq++, msg, tone: opts.tone ?? 'info', action: opts.action, duration: opts.duration ?? (opts.action ? 5000 : 3500) };
    this.toasts = [...this.toasts.slice(-2), t];
    setTimeout(() => this.dismissToast(t.id), t.duration);
    return t.id;
  }
  dismissAllToasts() {
    this.toasts = [];
  }
  dismissToast(id: number) {
    this.toasts = this.toasts.filter((t) => t.id !== id);
  }

  dialogOpened() {
    this.dialogsOpen++;
  }
  dialogClosed() {
    this.dialogsOpen = Math.max(0, this.dialogsOpen - 1);
  }
}

export const ui = new UI();

export function toast(msg: string, opts: { tone?: ToastTone; action?: ToastAction; duration?: number } = {}): number {
  return ui.toast(msg, opts);
}