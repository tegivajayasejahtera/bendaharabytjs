// Cross-cutting browser guard: no unexpected console errors, page errors, or API 4xx/5xx.
// Expected failures (wrong password, revoked session, offline fetch, admin-only 403) must be
// declared explicitly per test with allowApi / allowConsole.
import type { ConsoleMessage, Page, Request, Response } from '@playwright/test';

export interface AllowedApi {
  method?: string;
  url: RegExp;
  status: number | number[];
}

export interface GuardOptions {
  allowApi?: AllowedApi[];
  allowConsole?: RegExp[];
  allowPageError?: RegExp[];
}

interface ApiError { method: string; url: string; status: number; }
interface ConsoleError { text: string; url: string; }

export class PageGuard {
  readonly apiErrors: ApiError[] = [];
  readonly consoleErrors: ConsoleError[] = [];
  readonly pageErrors: string[] = [];
  private readonly requests = new WeakMap<Request, string>();

  constructor(page: Page) {
    page.on('request', (req) => this.requests.set(req, req.method()));
    page.on('response', (res: Response) => {
      const url = res.url();
      if (!url.includes('/api/')) return;
      if (res.status() >= 400) {
        const method = this.requests.get(res.request()) ?? res.request().method();
        this.apiErrors.push({ method, url, status: res.status() });
      }
    });
    page.on('console', (msg: ConsoleMessage) => {
      if (msg.type() !== 'error') return;
      this.consoleErrors.push({ text: msg.text(), url: msg.location().url });
    });
    page.on('pageerror', (err) => this.pageErrors.push(err.message));
  }

  private apiAllowed(e: ApiError, allowed: AllowedApi[]): boolean {
    return allowed.some((a) => {
      if (a.method && a.method !== e.method) return false;
      const statusOk = Array.isArray(a.status) ? a.status.includes(e.status) : a.status === e.status;
      return statusOk && a.url.test(e.url);
    });
  }

  /** Throws a detailed error when anything unexpected was observed. */
  assertClean(options: GuardOptions = {}): void {
    const allowApi = options.allowApi ?? [];
    const allowConsole = options.allowConsole ?? [];
    const allowPageError = options.allowPageError ?? [];

    const badApi = this.apiErrors.filter((e) => !this.apiAllowed(e, allowApi));
    const badPage = this.pageErrors.filter((p) => !allowPageError.some((r) => r.test(p)));
    const badConsole = this.consoleErrors.filter((c) => {
      if (allowConsole.some((r) => r.test(c.text))) return false;
      const failed = /Failed to load resource: the server responded with a status of (\d{3})/.exec(c.text);
      if (failed) {
        const status = Number(failed[1]);
        // Chromium reports failed HTTP responses as console errors; allow them only when the exact
        // API response was declared as expected above (matched by URL and status).
        return !this.apiErrors.some((e) => e.status === status && c.url.includes(e.url) && this.apiAllowed(e, allowApi));
      }
      return true;
    });

    if (!badApi.length && !badPage.length && !badConsole.length) return;
    const parts: string[] = [];
    if (badApi.length) parts.push('Unexpected API errors:\n' + badApi.map((e) => '  ' + e.method + ' ' + e.url + ' -> ' + e.status).join('\n'));
    if (badConsole.length) parts.push('Unexpected console errors:\n' + badConsole.map((c) => '  ' + c.text + (c.url ? ' [' + c.url + ']' : '')).join('\n'));
    if (badPage.length) parts.push('Unexpected page errors:\n' + badPage.map((p) => '  ' + p).join('\n'));
    throw new Error(parts.join('\n'));
  }
}

export function guardPage(page: Page): PageGuard {
  return new PageGuard(page);
}

/** Console/network noise that is expected while the browser is offline. */
export const OFFLINE_GUARD: GuardOptions = {
  allowConsole: [/Failed to fetch/i, /NetworkError/i, /Load failed/i, /ERR_INTERNET_DISCONNECTED/i, /ERR_NETWORK_CHANGED/i, /net::ERR_/i, /the network connection was lost/i],
};
