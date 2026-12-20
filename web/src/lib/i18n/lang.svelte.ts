// Minimal reactive i18n for Bendahara v3: Indonesian (default) and English.
// Components call t('Teks Indonesia', 'English text') so each surface stays readable in code.
export type Lang = 'id' | 'en';

const KEY = 'bd.lang';

function readLang(): Lang {
  try {
    return localStorage.getItem(KEY) === 'en' ? 'en' : 'id';
  } catch {
    return 'id';
  }
}

class LangState {
  lang = $state<Lang>('id');

  init() {
    this.lang = readLang();
    this.apply();
  }

  setLang(l: Lang) {
    this.lang = l === 'en' ? 'en' : 'id';
    try {
      localStorage.setItem(KEY, this.lang);
    } catch {
      /* private mode */
    }
    this.apply();
  }

  apply() {
    if (typeof document !== 'undefined') document.documentElement.lang = this.lang === 'en' ? 'en' : 'id';
  }
}

export const langState = new LangState();

/** Pick the active language's text for an inline pair. */
export function t(id: string, en: string): string {
  return langState.lang === 'en' ? en : id;
}

export function currentLang(): Lang {
  return langState.lang;
}
