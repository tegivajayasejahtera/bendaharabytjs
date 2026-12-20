<script lang="ts">
  import type { Snippet } from 'svelte';
  import { onDestroy, tick } from 'svelte';
  import { goto, pushState } from '$app/navigation';
  import { page } from '$app/state';
  import { ui } from '$lib/stores/ui.svelte';
  import { isReduced } from '$lib/motion/reduced.svelte';
  import { cubicOut } from 'svelte/easing';
  import type { TransitionConfig } from 'svelte/transition';
  import IconButton from './IconButton.svelte';
  import { t } from '$lib/i18n/lang.svelte';

  let {
    open = $bindable(false), title = '', onclose, children, footer, dismissible = true, label
  }: {
    open?: boolean; title?: string; onclose?: () => void; children?: Snippet; footer?: Snippet; dismissible?: boolean; label?: string;
  } = $props();

  let sheetEl: HTMLElement | undefined = $state();
  let dragY = $state(0);
  let dragging = $state(false);
  let depth = 0;
  let pushed = false;
  let registered = false;
  let opener: Element | null = null;
  const uid = Math.random().toString(36).slice(2);

  function slideUp(node: Element): TransitionConfig {
    if (isReduced()) return { duration: 120, css: (t) => 'opacity:' + t };
    return { duration: 280, easing: cubicOut, css: (t) => 'transform:translateY(' + (1 - t) * 100 + '%)' };
  }
  function fade(node: Element): TransitionConfig {
    return { duration: isReduced() ? 120 : 200, css: (t) => 'opacity:' + t };
  }

  /** Move the backdrop to <body> so no ancestor transform/stacking context can trap it under the tab bar. */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy() { node.remove(); } };
  }

  function close() {
    if (!open) return;
    open = false;
    // Tear down the history entry immediately: waiting for the route-state effect raced with
    // SvelteKit's own pop handling and left a ghost sheet on desktop (2026-12-11).
    if (pushed) {
      const cur = (page.state as { bdSheets?: number }).bdSheets ?? 0;
      pushed = false;
      if (cur >= depth && depth > 0) history.back();
      else
        void goto(location.href, {
          replaceState: true, noScroll: true, keepFocus: true,
          state: { bdSheets: Math.max(0, depth - 1) } as never
        }).catch(() => {});
    }
    onclose?.();
  }

  // Back button / history: each open sheet owns one shallow-routing entry.
  $effect(() => {
    if (open && !registered) {
      registered = true;
      ui.dialogOpened();
      opener = document.activeElement;
      depth = (page.state as { bdSheets?: number }).bdSheets ?? 0;
      depth += 1;
      try {
        pushState('', { bdSheets: depth } as never);
        pushed = true;
      } catch {
        pushed = false;
      }
      document.body.style.overflow = 'hidden';
      tick().then(() => sheetEl?.focus());
    } else if (!open && registered) {
      registered = false;
      ui.dialogClosed();
      document.body.style.overflow = '';
      pushed = false;
      (opener as HTMLElement | null)?.focus?.();
    }
  });

  $effect(() => {
    // browser back closed us
    const cur = (page.state as { bdSheets?: number }).bdSheets ?? 0;
    if (open && pushed && cur < depth) {
      pushed = false;
      close();
    }
  });

  onDestroy(() => {
    if (registered) {
      ui.dialogClosed();
      document.body.style.overflow = '';
    }
  });

  function onkey(e: KeyboardEvent) {
    if (e.key === 'Escape' && dismissible) {
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === 'Tab' && sheetEl) {
      const f = [...sheetEl.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  // swipe-down to close from handle/header
  let sy = 0;
  let st = 0;
  function pd(e: PointerEvent) {
    if (!dismissible) return;
    sy = e.clientY;
    st = performance.now();
    dragging = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function pm(e: PointerEvent) {
    if (!dragging) return;
    dragY = Math.max(0, e.clientY - sy);
  }
  function pu(e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    const dy = e.clientY - sy;
    const v = dy / Math.max(1, performance.now() - st);
    if (dy > 120 || v > 0.5) close();
    dragY = 0;
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="bd-sheet-backdrop" use:portal transition:fade onclick={(e) => e.target === e.currentTarget && dismissible && close()} data-sheet={uid}>
    <div
      class="bd-sheet"
      role="dialog"
      aria-modal="true"
      aria-label={label ?? title}
      tabindex="-1"
      bind:this={sheetEl}
      onkeydown={onkey}
      transition:slideUp
      style="transform:translateY({dragY}px);{dragging ? '' : dragY === 0 ? '' : 'transition:transform 200ms var(--bd-ease-out)'}"
    >
      <div class="bd-sheet__handle" onpointerdown={pd} onpointermove={pm} onpointerup={pu} onpointercancel={pu} role="presentation"></div>
      {#if !title && dismissible}
        <!-- Untitled sheets still need a reachable close control (the add sheet has no title on create). -->
        <div class="bd-sheet__head bd-sheet__head--bare">
          <span class="bd-sheet__title" role="presentation"></span>
          <IconButton icon="close" label={t('Tutup', 'Close')} onclick={(e) => { e.stopPropagation(); close(); }} data-testid="sheet-close" />
        </div>
      {/if}
      {#if title}
        <!-- Only the title drags; the close button keeps its own pointer events (it was dead on desktop). -->
        <div class="bd-sheet__head">
          <h2 class="bd-sheet__title" onpointerdown={pd} onpointermove={pm} onpointerup={pu} onpointercancel={pu} role="presentation">{title}</h2>
          {#if dismissible}<IconButton icon="close" label={t('Tutup', 'Close')} onclick={(e) => { e.stopPropagation(); close(); }} data-testid="sheet-close" />{/if}
        </div>
      {/if}
      <div class="bd-sheet__body">{@render children?.()}</div>
      {#if footer}<div class="bd-sheet__foot">{@render footer()}</div>{/if}
    </div>
  </div>
{/if}
