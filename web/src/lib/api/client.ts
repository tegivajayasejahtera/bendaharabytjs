import { base } from '$app/paths';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  body?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown, body?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.body = body;
  }
  /** True for failures that mean "no connection / server down" rather than a rejected request. */
  get transient() {
    return this.status === 0 || this.status >= 500 || this.status === 429;
  }
  get auth() {
    return this.status === 401 || this.status === 403;
  }
}

export function apiUrl(path: string): string {
  return base + '/api' + (path.startsWith('/') ? path : '/' + path);
}

let ledgerId: string | null = null;
let clientId: string | null = null;
let onAuthLost: (() => void) | null = null;
let onLocked: ((code: string) => void) | null = null;
export function setApiContext(ctx: { ledgerId?: string | null; clientId?: string | null }) {
  if (ctx.ledgerId !== undefined) ledgerId = ctx.ledgerId;
  if (ctx.clientId !== undefined) clientId = ctx.clientId;
}
export function getApiContext() {
  return { ledgerId, clientId };
}
export function setAuthHandlers(h: { onAuthLost?: () => void; onLocked?: (code: string) => void }) {
  if (h.onAuthLost) onAuthLost = h.onAuthLost;
  if (h.onLocked) onLocked = h.onLocked;
}

export interface ApiOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  // The active space is sent on every request, including /me (the client picks the stored space).
  if (ledgerId && !path.startsWith('/auth/')) headers['X-Ledger-Id'] = ledgerId;
  if (clientId) headers['X-Client-Id'] = clientId;
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15000);
  opts.signal?.addEventListener('abort', () => ctrl.abort());
  let res: Response;
  try {
    res = await fetch(apiUrl(path), {
      method: opts.method ?? (body ? 'POST' : 'GET'),
      headers,
      body,
      credentials: 'same-origin',
      signal: ctrl.signal,
      redirect: 'manual'
    });
  } catch (e) {
    throw new ApiError(0, 'network', 'Tidak ada koneksi.', e);
  } finally {
    clearTimeout(timer);
  }
  if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
    throw new ApiError(0, 'network', 'Tidak ada koneksi.');
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (res.ok) throw new ApiError(res.status, 'bad_response', 'Aplikasi tidak dapat membaca respons server.');
    }
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; code?: string; details?: unknown };
    if (res.status === 401 && d.code === 'unauthorized') onAuthLost?.();
    if (res.status === 423 && (d.code === 'pin_locked' || d.code === 'org_pin_required')) onLocked?.(d.code);
    throw new ApiError(res.status, d.code ?? 'http_' + res.status, d.error ?? 'Server mengalami kesalahan.', d.details, data);
  }
  return data as T;
}
