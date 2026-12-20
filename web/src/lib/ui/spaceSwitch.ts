import { base } from '$app/paths';

// Space switching handshake with boot. The chosen space id is stored locally and the shell
// reloads; boot (Lead-owned) reads requestedSpaceId() and selects that space before sync.
const KEY = 'bd.active_space';

export function requestedSpaceId(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function switchSpace(id: string): void {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* storage unavailable */
  }
  location.assign(base + '/');
}

export function clearRequestedSpace(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}
