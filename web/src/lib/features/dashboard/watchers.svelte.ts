// Background feature watchers (SPEC §8.8, §8.13, §9.8). Started once after hydration by the shell (and by Beranda as a fallback):
//  - budget 80% / 100% crossing toasts (once per category, month and threshold),
//  - previous month closed under budget -> confetti + toast (once per household, synced setting),
//  - goal reached -> achieved_at + confetti.
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import { toast } from '$lib/stores/ui.svelte';
import { budgetCycleFor, budgetSummaryCycle, goalProgress, warnBeforeOverEnabled } from '$lib/stores/selectors';
import { prevMonth } from '$domain/date.js';
import { haptic } from '$lib/motion/haptics';
import { celebrate } from '$lib/motion/confetti';
import { formatCompact, monthName } from '$lib/i18n/format';
import { t } from '$lib/i18n/lang.svelte';
import { setLastBudgetCelebrated } from '$lib/actions/budget';
import { markAchieved } from '$lib/actions/goal';

const STORE_KEY = 'bd.budgetAlerts';
const WARMUP_MS = 2500;

let started = false;
let stopRoot: (() => void) | null = null;

function loadNotified(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}
function saveNotified(s: Set<string>, month: string) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify([...s].filter((k) => k.includes(':' + month + ':'))));
  } catch {
    /* storage unavailable */
  }
}

export function startFeatureWatchers(): () => void {
  if (started || typeof window === 'undefined') return () => stopFeatureWatchers();
  started = true;
  const notified = loadNotified();
  let warm = $state(false);
  let monthChecked = '';
  const goalBusy = new Set<string>();
  const timer = setTimeout(() => (warm = true), WARMUP_MS);

  stopRoot = $effect.root(() => {
    // Budget thresholds
    $effect(() => {
      if (!ledger.ready || !ledger.setupDone) return;
      if (!warnBeforeOverEnabled()) return;
      const month = budgetCycleFor(session.currentMonth).monthKey;
      const sum = budgetSummaryCycle(month);
      const w = warm;
      let changed = false;
      // sum.items is level-1 only and each row is already the roll-up of its subcategory caps,
      // so a parent + child cap produces one toast per category and month (feedback 10).
      for (const it of sum.items) {
        if (it.available == null || !(it.available > 0)) continue;
        for (const threshold of [0.8, 1]) {
          const key = session.ledgerId + ':' + month + ':' + it.category_id + ':' + threshold * 100;
          if (it.pct < threshold || notified.has(key)) continue;
          notified.add(key);
          changed = true;
          if (!w) continue; // initial data: remember silently
          const name = ledger.category(it.category_id)?.name ?? t('Kategori', 'Category');
          if (threshold === 1) {
            notified.add(session.ledgerId + ':' + month + ':' + it.category_id + ':80');
            toast(name + ' ' + t('sudah melewati batas', 'is over its limit'), { tone: 'warning', duration: 5000 });
          } else if (it.pct < 1) toast(name + ' ' + t('sudah ', 'is at ') + Math.round(it.pct * 100) + t('% dari batas', '% of the limit'), { tone: 'warning', duration: 5000 });
          haptic('warning');
        }
      }
      if (changed) saveNotified(notified, month);
    });

    // Month closed under budget
    $effect(() => {
      if (!warm || !ledger.ready || !ledger.setupDone) return;
      const current = budgetCycleFor(session.currentMonth).monthKey;
      const prev = prevMonth(current);
      if (monthChecked === prev) return;
      const sum = budgetSummaryCycle(prev);
      const last = ledger.setting<string | null>('last_budget_celebrated');
      monthChecked = prev;
      if (sum.totals.available > 0 && sum.totals.spent <= sum.totals.available && (!last || last < prev)) {
        toast(t('Pengeluaran ', '') + monthName(prev) + ' ' + t('di bawah anggaran. Sisa anggaran: ', 'ended under budget. Saved ') + formatCompact(sum.totals.remaining) + '.', { tone: 'success', duration: 6000 });
        void celebrate();
        void setLastBudgetCelebrated(prev);
      }
    });

    // Goals reached
    $effect(() => {
      if (!warm || !ledger.ready || !ledger.setupDone) return;
      for (const g of ledger.goals) {
        if (g.archived || g.achieved_at || goalBusy.has(g.id)) continue;
        const p = goalProgress(g.id);
        if (p?.reached) {
          goalBusy.add(g.id);
          void markAchieved(g);
        }
      }
    });
  });

  return () => {
    clearTimeout(timer);
    stopFeatureWatchers();
  };
}

export function stopFeatureWatchers() {
  stopRoot?.();
  stopRoot = null;
  started = false;
}
