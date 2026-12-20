// PWA: service worker registration + update flow (SPEC §11.3) and install hints (SPEC §11.4).
import { base } from '$app/paths';
import { ui } from '$lib/stores/ui.svelte';
import { syncStatus } from '$lib/sync/status.svelte';
import { getDb } from '$lib/db/idb';
import { hasAnyDraft } from '$lib/features/drafts/drafts';
import type { OutboxOp } from '$lib/api/types';

class Pwa {
  installEvent = $state<BeforeInstallPromptEvent | null>(null);
  standalone = $state(false);
  isIos = $state(false);
  registration: ServiceWorkerRegistration | null = null;
  #lastUpdate = 0;

  init() {
    if (typeof window === 'undefined') return;
    this.standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    this.isIos = /iPhone|iPad/.test(navigator.userAgent);
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.installEvent = e as BeforeInstallPromptEvent;
    });
    window.addEventListener('appinstalled', () => {
      this.installEvent = null;
      this.standalone = true;
    });
  }

  get canShowIosHint() {
    return this.isIos && !this.standalone;
  }

  async install() {
    const e = this.installEvent;
    if (!e) return;
    await e.prompt();
    await e.userChoice;
    this.installEvent = null;
  }

  async register() {
    if (!('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.register(base + '/service-worker.js', {
        scope: base + '/',
        type: import.meta.env.DEV ? 'module' : 'classic'
      });
      this.registration = reg;
      const check = () => this.#checkWaiting();
      reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', check));
      check();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (Date.now() - this.#lastUpdate < 30 * 60 * 1000) return;
        this.#lastUpdate = Date.now();
        void reg.update().catch(() => {});
      });
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) return;
        reloading = true;
        location.reload();
      });
    } catch {
      /* SW unavailable (dev, http) */
    }
  }

  async #safeToApply(): Promise<boolean> {
    if (ui.dialogsOpen > 0 || location.pathname.endsWith('/setup')) return false;
    // Never auto-reload a page that holds a half-filled form: the update keeps waiting and the
    // member is offered "Muat ulang" instead (feedback 11, 2026-12-12).
    if (await hasAnyDraft()) return false;
    try {
      const db = await getDb();
      const ops = (await db.getAll('outbox')) as OutboxOp[];
      return !ops.some((o) => o.state === 'inflight');
    } catch {
      return true;
    }
  }

  async #checkWaiting() {
    const w = this.registration?.waiting;
    if (!w || !navigator.serviceWorker.controller) return;
    if (await this.#safeToApply()) {
      w.postMessage({ type: 'SKIP_WAITING' });
      return;
    }
    syncStatus.updateReady = true;
    ui.toast('Versi baru siap', { action: { label: 'Muat ulang', run: () => this.applyUpdate() }, duration: 8000 });
  }

  /** Called on navigations: apply a waiting update once conditions are met. */
  async applyIfPossible() {
    if (syncStatus.updateReady && (await this.#safeToApply())) this.applyUpdate();
  }

  applyUpdate() {
    this.registration?.waiting?.postMessage({ type: 'SKIP_WAITING' });
  }
}

export const pwa = new Pwa();
