<script lang="ts">
  // Brand mark (SPEC §10.3). Idle: the ring breathes and the accent dot pulses; on mount (and on
  // every remount, which is how the shell replays it on tab changes) the mark pops in once.
  // Both animations are decorative and are disabled by prefers-reduced-motion.
  let { size = 24 }: { size?: number } = $props();
</script>

<svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label="Bendahara" class="bd-mark">
  <rect x="12" y="6" width="8" height="52" rx="4" fill="var(--color-text)" />
  <circle class="bd-mark__ring" cx="38" cy="40" r="14.5" fill="none" stroke="var(--color-text)" stroke-width="7" />
  <circle class="bd-mark__dot" cx="38" cy="40" r="5" fill="var(--color-accent)" />
</svg>

<style>
  .bd-mark {
    display: block;
    overflow: visible;
    transform-origin: 50% 50%;
    animation: bd-mark-pop 420ms var(--bd-ease-emph) both;
  }
  .bd-mark__ring {
    transform-origin: 38px 40px;
    animation: bd-mark-breathe 5.5s ease-in-out infinite;
  }
  .bd-mark__dot {
    transform-origin: 38px 40px;
    animation: bd-mark-pulse 5.5s ease-in-out infinite;
  }

  /* One-shot entrance: remounting the component (e.g. #key path in the header) replays it. */
  @keyframes bd-mark-pop {
    0% {
      opacity: 0;
      transform: scale(0.82);
    }
    60% {
      opacity: 1;
      transform: scale(1.06);
    }
    100% {
      opacity: 1;
      transform: scale(1);
    }
  }

  /* Idle breathing: the ring swells a hair while the accent dot pulses in counterpoint. */
  @keyframes bd-mark-breathe {
    0%,
    100% {
      transform: scale(1);
      opacity: 1;
    }
    50% {
      transform: scale(1.035);
      opacity: 0.92;
    }
  }
  @keyframes bd-mark-pulse {
    0%,
    100% {
      transform: scale(1);
    }
    50% {
      transform: scale(1.12);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .bd-mark,
    .bd-mark__ring,
    .bd-mark__dot {
      animation: none;
    }
  }
</style>
