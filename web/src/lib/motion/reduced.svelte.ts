// Live prefers-reduced-motion flag (SPEC §9.10).
class Reduced {
  value = $state(false);
  #started = false;

  start() {
    if (this.#started || typeof matchMedia === 'undefined') return;
    this.#started = true;
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
      this.value = mq.matches;
      document.documentElement.classList.toggle('bd-reduced', mq.matches);
    };
    apply();
    mq.addEventListener('change', apply);
  }
}

export const reduced = new Reduced();

export function isReduced(): boolean {
  if (typeof matchMedia === 'undefined') return false;
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}
