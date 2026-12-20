// Celebration confetti (SPEC §9.8). Lazy-loaded; never runs with reduced motion.
import { isReduced } from './reduced.svelte';
import { haptic } from './haptics';

function token(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export async function celebrate(): Promise<boolean> {
  if (isReduced()) return false;
  haptic('celebrate');
  const confetti = (await import('canvas-confetti')).default;
  const colors = [
    token('--color-accent', '#2f6feb'),
    token('--color-success', '#17a34a'),
    token('--color-warning', '#faad14'),
    token('--bd-cat-1', '#e8590c'),
    token('--bd-cat-8', '#d6336c')
  ];
  const canvas = document.createElement('canvas');
  canvas.className = 'bd-confetti';
  canvas.dataset.testid = 'confetti';
  document.body.appendChild(canvas);
  const fire = confetti.create(canvas, { resize: true, useWorker: false, disableForReducedMotion: true });
  await fire({ particleCount: 120, spread: 70, origin: { y: 0.7 }, colors, ticks: 90 });
  setTimeout(() => {
    fire.reset();
    canvas.remove();
  }, 400);
  return true;
}
