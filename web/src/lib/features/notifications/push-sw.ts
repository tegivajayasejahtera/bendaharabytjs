// Pure helpers used by the service worker (and unit tests) for Web Push display + click routing.
// All returned paths include the app base path so the SW works under a mount prefix.

export interface PushNotificationPayload {
  title: string;
  options: {
    body: string;
    tag: string;
    icon: string;
    badge: string;
    data: { url: string };
  };
}

/**
 * Resolve a notification target to a base-prefixed path. Accepts app-relative paths
 * ("/tagihan", "tagihan") and same-origin absolute URLs; anything else falls back to /pengingat.
 */
export function resolveNotificationPath(base: string, raw: unknown, origin?: string): string {
  const b = String(base || '').replace(/\/+$/, '');
  const fallback = b + '/pengingat';
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const s = raw.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.startsWith('//')) {
    try {
      const u = new URL(s);
      if (!origin || u.origin !== origin) return fallback;
      let path = u.pathname + u.search + u.hash;
      if (b && !(path === b || path.startsWith(b + '/'))) path = b + (path.startsWith('/') ? path : '/' + path);
      return path;
    } catch {
      return fallback;
    }
  }
  const path = s.startsWith('/') ? s : '/' + s;
  if (b && (path === b || path.startsWith(b + '/'))) return path;
  return b + path;
}

/** Build title + NotificationOptions from a push payload ({title, body, url, tag}). */
export function buildPushNotification(base: string, data: unknown, origin?: string): PushNotificationPayload {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const b = String(base || '').replace(/\/+$/, '');
  const title = typeof d.title === 'string' && d.title.trim() ? d.title.trim() : 'Bendahara';
  const body = typeof d.body === 'string' ? d.body : '';
  const tag = typeof d.tag === 'string' && d.tag.trim() ? d.tag.trim().slice(0, 128) : 'bd-reminder';
  const path = resolveNotificationPath(base, d.url, origin);
  return {
    title,
    options: {
      body,
      tag,
      icon: b + '/icons/icon-192.png',
      badge: b + '/icons/icon-192.png',
      data: { url: path }
    }
  };
}
