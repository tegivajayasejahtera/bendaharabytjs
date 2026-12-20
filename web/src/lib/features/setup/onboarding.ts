// Second-member onboarding (SPEC amendment A2, reworked 2026-12-11 feedback round).
//
// A member who did not run the household wizard is sent through the same steps 3–9 once, with the
// household data already visible, then finishes on Beranda. State lives in the existing synced
// settings rows: ledger setting `L:setup_by` (who completed the wizard) and per-member
// `M:<memberId>:onboarding_done` (this member already saw the review).
//
// Pure module: no side effects and no `$app/*` imports, so the shell layout can import it freely.
// The caller supplies the base path (SvelteKit's `base`) when building the URL.
import { repo } from '$lib/db/repo';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import type { Setting } from '$lib/api/types';

/** Member setting key: the member finished (or skipped) the second-member household review. */
export const ONBOARDING_DONE_KEY = 'onboarding_done';
/** Ledger setting key: member id that completed the household wizard. */
export const SETUP_BY_KEY = 'setup_by';
/** Setup route for the second-member review; `sambutan=1` switches Wizard into review mode. */
export const ONBOARDING_PATH = '/setup?sambutan=1&ulang=1';
/** Query flag that marks the review mode in the setup route. */
export const ONBOARDING_PARAM = 'sambutan';

/** Settings row id for a member-scoped key. */
export function onboardingSettingId(memberId: string): string {
  return 'M:' + memberId + ':' + ONBOARDING_DONE_KEY;
}

/** Full route for the review, including the deployment base path (e.g. '/bendahara-v3'). */
export function onboardingHref(base = ''): string {
  return base.replace(/\/+$/, '') + ONBOARDING_PATH;
}

function ledgerSetting<T>(key: string): T | null {
  const row = ledger.get('settings', 'L:' + key) as Setting | undefined;
  return row ? (row.value as T) : null;
}

function memberSetting<T>(memberId: string, key: string): T | null {
  if (!memberId) return null;
  const row = ledger.get('settings', 'M:' + memberId + ':' + key) as Setting | undefined;
  return row ? (row.value as T) : null;
}

/** Member id that completed the household wizard (`L:setup_by`), or '' when not recorded yet. */
export function setupByMember(): string {
  const id = ledgerSetting<string>(SETUP_BY_KEY);
  return typeof id === 'string' ? id : '';
}

/** True when `memberId` is not the member who ran the wizard (i.e. joins an existing household). */
export function isSecondMember(memberId: string = session.memberId): boolean {
  const setupBy = setupByMember();
  return !!memberId && !!setupBy && setupBy !== memberId;
}

/** Member already saw the household review (`M:<memberId>:onboarding_done === true`). */
export function hasDoneOnboarding(memberId: string = session.memberId): boolean {
  return memberSetting<boolean>(memberId, ONBOARDING_DONE_KEY) === true;
}

/**
 * Side-effect free predicate for the shell layout: the signed-in member should be sent through the
 * second-member household review (steps 3–9) before using Beranda. False for a fresh household
 * (`setup_completed_at` unset), for the member who ran the wizard, and once the review is done.
 */
export function shouldStartSecondMemberOnboarding(memberId: string = session.memberId): boolean {
  if (!memberId || !ledger.ready || !ledger.setupDone) return false;
  if (!isSecondMember(memberId)) return false;
  return !hasDoneOnboarding(memberId);
}

/** Ready-to-use redirect target for the layout, or null when no review is due. */
export function onboardingRedirect(base = ''): string | null {
  return shouldStartSecondMemberOnboarding() ? onboardingHref(base) : null;
}

/**
 * Records that the member finished the household review. Awaiting this updates the in-memory ledger
 * before returning, so a layout redirect effect re-evaluates against the new value (no loop).
 */
export async function markSecondMemberOnboardingDone(memberId: string = session.memberId): Promise<void> {
  if (!memberId) return;
  await repo.save('settings', {
    id: onboardingSettingId(memberId),
    member_id: memberId,
    key: ONBOARDING_DONE_KEY,
    value: true
  });
}
