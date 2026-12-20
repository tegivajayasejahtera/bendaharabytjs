// Identity + "today" (SPEC §7.3). today follows the household time zone and ticks over at midnight.
import { todayIn } from '$domain/date.js';
import type { MeResponse } from '$lib/api/types';

export const DEFAULT_TZ = 'Asia/Makassar';

class Session {
  me = $state<MeResponse | null>(null);
  tz = $state(DEFAULT_TZ);
  today = $state(todayIn(DEFAULT_TZ));
  #timer: ReturnType<typeof setTimeout> | null = null;

  get member() {
    return this.me?.member ?? null;
  }
  get publicRole(): string {
    return this.me?.member.public_role ?? this.me?.member.role ?? 'owner';
  }
  get spaces() {
    return this.me?.spaces ?? [];
  }
  get currentSpace() {
    const me = this.me;
    return me ? ((me.spaces ?? []).find((s) => s.id === me.ledger.id) ?? null) : null;
  }
  get mode(): 'personal' | 'couple' | 'business' {
    return this.me?.ledger.mode ?? 'personal';
  }
  get isCouple() { return this.mode === 'couple'; }
  get isBusiness() { return this.mode === 'business'; }
  get isPersonal() { return this.mode === 'personal'; }
  get isPinLocked() { return !!this.me?.pin?.locked; }
  get isOrgLocked() { return !!this.me?.org_pin?.required; }
  get memberId(): string {
    return this.me?.member.id ?? '';
  }
  get ledgerId(): string {
    return this.me?.ledger.id ?? '';
  }
  get username(): string {
    return this.me?.user.username ?? '';
  }
  get currentMonth(): string {
    return this.today.slice(0, 7);
  }

  setMe(me: MeResponse) {
    this.me = me;
    this.refreshToday();
  }

  refreshToday() {
    const t = todayIn(this.tz);
    if (t !== this.today) this.today = t;
  }

  /** Re-evaluate today at the next midnight (and whenever the tab becomes visible). */
  startClock() {
    if (this.#timer || typeof window === 'undefined') return;
    const tick = () => {
      this.refreshToday();
      const now = new Date();
      const ms = 86400000 - ((now.getTime() + 8 * 3600000) % 86400000) + 1000;
      this.#timer = setTimeout(tick, Math.min(ms, 3600000));
    };
    tick();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.refreshToday();
    });
  }
}

export const session = new Session();
