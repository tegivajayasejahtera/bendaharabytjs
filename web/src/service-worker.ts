/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
// Service worker (SPEC §11.3): precache the app shell, cache-first for immutable assets and receipt images,
// network-first (3 s) for navigations, and NEVER touch other /api requests (money data lives in IndexedDB).
import { build, files, version, base } from '$service-worker';
import { buildPushNotification, resolveNotificationPath } from '$lib/features/notifications/push-sw';

const sw = self as unknown as ServiceWorkerGlobalScope;
const SHELL = 'bd-shell-' + version;
const RECEIPTS = 'bd-receipts';
const SHELL_URL = base + '/';
const PRECACHE = [...build, ...files, base + '/manifest.webmanifest'];

sw.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL);
      await cache.add(new Request(SHELL_URL, { cache: 'reload', headers: { Accept: 'text/html' } }));
      await Promise.all(PRECACHE.map((u) => cache.add(new Request(u, { cache: 'reload' })).catch(() => undefined)));
    })()
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('bd-shell-') && key !== SHELL) await caches.delete(key);
      }
    })()
  );
});

sw.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') void sw.skipWaiting();
});

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

async function navigate(req: Request): Promise<Response> {
  try {
    // Gate redirects / 401 / 403 are returned as-is so the portal login page can show.
    return await withTimeout(fetch(req), 3000);
  } catch {
    const cached = await caches.match(SHELL_URL);
    return cached ?? Response.error();
  }
}

async function cacheFirst(req: Request, cacheName = SHELL): Promise<Response> {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    const cache = await caches.open(cacheName);
    await cache.put(req, res.clone());
  }
  return res;
}

let receiptPuts = 0;
async function receiptFile(req: Request): Promise<Response> {
  const cache = await caches.open(RECEIPTS);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    await cache.put(req, res.clone());
    if (++receiptPuts % 25 === 0) {
      const keys = await cache.keys();
      for (const k of keys.slice(0, Math.max(0, keys.length - 300))) await cache.delete(k);
    }
  }
  return res;
}

sw.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== sw.location.origin) return;
  const path = url.pathname;
  if (path.startsWith(base + '/api/')) {
    if (/\/api\/receipts\/[^/]+\/file$/.test(path)) event.respondWith(receiptFile(req));
    return;
  }
  if (req.mode === 'navigate') {
    event.respondWith(navigate(req));
    return;
  }
  if (path.startsWith(base + '/_app/immutable/') || path.startsWith(base + '/fonts/') || path.startsWith(base + '/icons/') || PRECACHE.includes(path)) {
    event.respondWith(cacheFirst(req));
  }
});

// Web Push: show the reminder notification. Payload = { title, body, url, tag } (paths are
// app-relative; the helpers add the base path and reject off-origin URLs).
sw.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let data: unknown = {};
      try {
        data = event.data ? event.data.json() : {};
      } catch {
        try {
          data = { body: event.data ? event.data.text() : '' };
        } catch {
          data = {};
        }
      }
      const shown = buildPushNotification(base, data, sw.location.origin);
      await sw.registration.showNotification(shown.title, shown.options);
    })()
  );
});

// Notification click: focus an existing app window and route it to the reminder link, else open one.
sw.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = (event.notification.data ?? {}) as { url?: unknown };
  const path = resolveNotificationPath(base, data.url, sw.location.origin);
  const target = sw.location.origin + path;
  event.waitUntil(
    (async () => {
      const wins = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const sameOrigin = wins.filter((c) => {
        try {
          return new URL(c.url).origin === sw.location.origin;
        } catch {
          return false;
        }
      });
      const chosen = sameOrigin.find((c) => c.url.split('#')[0] === target) ?? sameOrigin[0];
      if (chosen) {
        if ('focus' in chosen) {
          try {
            await chosen.focus();
          } catch {
            /* focus may be refused by the browser */
          }
        }
        if (chosen.url !== target && 'navigate' in chosen) {
          try {
            await (chosen as WindowClient).navigate(target);
          } catch {
            /* navigation may be blocked; focus is still useful */
          }
        }
        return;
      }
      await sw.clients.openWindow(target);
    })()
  );
});
