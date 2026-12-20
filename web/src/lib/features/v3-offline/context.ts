// Active cache/outbox scope: the signed-in user + active space.
import { session } from '$lib/stores/session.svelte';
import type { OfflineCtx } from './types';

let override: OfflineCtx | null = null;
let overrideSet = false;

export function makeOfflineCtx(username: string, spaceId: string, memberId = ''): OfflineCtx {
  return { username, spaceId, memberId, key: username + ':' + spaceId };
}

export function setOfflineContextForTests(ctx: OfflineCtx | null): void {
  overrideSet = true;
  override = ctx;
}

export function clearOfflineContextForTests(): void {
  overrideSet = false;
  override = null;
}

export function currentOfflineCtx(): OfflineCtx | null {
  if (overrideSet) return override;
  try {
    const username = session.username;
    const spaceId = session.ledgerId;
    if (!username || !spaceId) return null;
    return makeOfflineCtx(username, spaceId, session.memberId);
  } catch {
    return null;
  }
}
