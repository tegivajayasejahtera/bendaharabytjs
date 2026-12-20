// Per-device preferences (SPEC §4.6, §10.5): theme + haptics, persisted in localStorage.
export type ThemePref = 'system' | 'light' | 'dark';

function read(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

class Prefs {
  theme = $state<ThemePref>('system');
  haptics = $state<'on' | 'off'>('on');

  init() {
    const t = read('bd.theme', 'system');
    this.theme = t === 'light' || t === 'dark' ? t : 'system';
    this.haptics = read('bd.haptics', 'on') === 'off' ? 'off' : 'on';
    this.applyTheme();
  }

  setTheme(t: ThemePref) {
    this.theme = t;
    try {
      localStorage.setItem('bd.theme', t);
    } catch {
      /* private mode */
    }
    this.applyTheme();
  }

  setHaptics(on: boolean) {
    this.haptics = on ? 'on' : 'off';
    try {
      localStorage.setItem('bd.haptics', this.haptics);
    } catch {
      /* ignore */
    }
  }


  applyTheme() {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (this.theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', this.theme);
    const dark = this.theme === 'dark' || (this.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    const forced = this.theme !== 'system';
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      const meta = m as HTMLMetaElement;
      if (forced) {
        meta.removeAttribute('media');
        meta.content = dark ? '#1d1d1d' : '#fafafa';
      } else {
        const isDarkTag = meta.dataset.scheme === 'dark';
        meta.setAttribute('media', '(prefers-color-scheme: ' + (isDarkTag ? 'dark' : 'light') + ')');
        meta.content = isDarkTag ? '#1d1d1d' : '#fafafa';
      }
    });
  }
}

export const prefs = new Prefs();
