<script lang="ts">
  import { onDestroy } from 'svelte';
  import Icon from '$lib/ui/Icon.svelte';
  import IconButton from '$lib/ui/IconButton.svelte';
  import ConfirmDialog from '$lib/ui/ConfirmDialog.svelte';
  import { receiptSrc, removeReceipt } from '$lib/actions/receipt';
  import { ui, toast } from '$lib/stores/ui.svelte';
  import { haptic } from '$lib/motion/haptics';
  import type { Receipt } from '$lib/api/types';
  import { t } from '$lib/i18n/lang.svelte';

  let { receipts, index = $bindable(0), open = $bindable(false), editable = false }: { receipts: Receipt[]; index?: number; open?: boolean; editable?: boolean } = $props();

  const cur = $derived(receipts[Math.min(index, receipts.length - 1)]);
  let src = $state('');
  let scale = $state(1);
  let tx = $state(0);
  let ty = $state(0);
  let drag = $state(0);
  let confirmDel = $state(false);
  let counted = false;

  $effect(() => {
    const r = cur;
    if (!open || !r) return;
    let alive = true;
    let revoke: (() => void) | undefined;
    scale = 1;
    tx = ty = 0;
    receiptSrc(r).then((s) => {
      if (!alive) return s.revoke();
      src = s.url;
      revoke = s.revoke;
    });
    return () => {
      alive = false;
      revoke?.();
      src = '';
    };
  });
  $effect(() => {
    if (open && !counted) {
      counted = true;
      ui.dialogOpened();
      queueMicrotask(() => document.querySelector<HTMLElement>('.rv button')?.focus());
    } else if (!open && counted) {
      counted = false;
      ui.dialogClosed();
    }
  });
  onDestroy(() => {
    if (counted) ui.dialogClosed();
  });

  const pts = new Map<number, { x: number; y: number }>();
  let startDist = 0;
  let startScale = 1;
  let sx = 0;
  let sy = 0;
  let stx = 0;
  let sty = 0;
  let lastTap = 0;
  function dist() {
    const [a, b] = [...pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  function down(e: PointerEvent) {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      startDist = dist();
      startScale = scale;
    } else {
      sx = e.clientX;
      sy = e.clientY;
      stx = tx;
      sty = ty;
      const now = performance.now();
      if (now - lastTap < 280) {
        scale = scale > 1 ? 1 : 2.5;
        tx = ty = 0;
      }
      lastTap = now;
    }
  }
  function move(e: PointerEvent) {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      scale = Math.min(5, Math.max(1, (startScale * dist()) / Math.max(1, startDist)));
    } else if (scale > 1) {
      tx = stx + (e.clientX - sx);
      ty = sty + (e.clientY - sy);
    } else drag = e.clientX - sx;
  }
  function up(e: PointerEvent) {
    pts.delete(e.pointerId);
    if (pts.size) return;
    if (scale <= 1.02) {
      scale = 1;
      tx = ty = 0;
      if (Math.abs(drag) > 60) {
        const next = index + (drag < 0 ? 1 : -1);
        if (next >= 0 && next < receipts.length) {
          index = next;
          haptic('tick');
        }
      }
    }
    drag = 0;
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') open = false;
    else if (e.key === 'ArrowRight' && index < receipts.length - 1) index++;
    else if (e.key === 'ArrowLeft' && index > 0) index--;
  }
  async function del() {
    if (!cur) return;
    await removeReceipt(cur);
    haptic('delete');
    toast(t('Foto struk dihapus', 'Receipt photo deleted'));
    if (receipts.length <= 1) open = false;
    else index = Math.max(0, index - 1);
  }
  const ext = $derived(cur?.mime === 'image/png' ? 'png' : cur?.mime === 'image/webp' ? 'webp' : 'jpg');
</script>

<svelte:window onkeydown={open ? key : undefined} />

{#if open && cur}
  <div class="rv" role="dialog" aria-modal="true" aria-label={t('Foto struk', 'Receipt photo')}>
    <div class="rv__bar">
      <IconButton icon="close" label={t('Tutup', 'Close')} onclick={() => (open = false)} />
      <span class="rv__n bd-num">{Math.min(index, receipts.length - 1) + 1} / {receipts.length}</span>
      <span class="bd-spacer"></span>
      {#if src}<a class="bd-btn bd-btn--ghost bd-btn--icon rv__ico" href={src} download="struk-{cur.id.slice(0, 8)}.{ext}" aria-label={t('Unduh foto struk', 'Download')}><Icon name="download" /></a>{/if}
      {#if editable}<IconButton icon="trash" label={t('Hapus foto struk', 'Remove photo')} onclick={() => (confirmDel = true)} />{/if}
    </div>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="rv__stage" onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>
      {#if src}
        <img {src} alt={t('Foto struk', 'Receipt photo')} draggable="false" style="transform:translate({tx + drag}px,{ty}px) scale({scale});transition:{pts.size || drag ? 'none' : 'transform 200ms var(--bd-ease-out)'}" />
      {/if}
    </div>
    {#if receipts.length > 1}
      <div class="rv__dots" aria-hidden="true">{#each receipts as r, i (r.id)}<i class:on={i === index}></i>{/each}</div>
    {/if}
  </div>
{/if}
<ConfirmDialog bind:open={confirmDel} title={t('Hapus foto struk?', 'Delete receipt photo?')} message={t('Bendahara akan menghapus foto ini dari transaksi.', 'This photo is deleted from the transaction.')} confirmLabel={t('Hapus foto struk', 'Delete')} danger onconfirm={del} />

<style>
  .rv {
    position: fixed;
    inset: 0;
    z-index: 90;
    background: rgba(0, 0, 0, 0.94);
    display: flex;
    flex-direction: column;
    color: #fff;
  }
  .rv__bar {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: calc(var(--bd-safe-top) + var(--space-2)) var(--space-3) var(--space-2);
  }
  .rv__bar :global(.bd-btn) {
    color: #fff;
  }
  .rv__n {
    font-size: var(--text-sm-size);
  }
  .rv__stage {
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    touch-action: none;
  }
  .rv__stage img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    user-select: none;
    -webkit-user-select: none;
  }
  .rv__dots {
    display: flex;
    justify-content: center;
    gap: 6px;
    padding: var(--space-3) 0 calc(var(--bd-safe-bottom) + var(--space-3));
  }
  .rv__dots i {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.4);
  }
  .rv__dots i.on {
    background: #fff;
  }
</style>
