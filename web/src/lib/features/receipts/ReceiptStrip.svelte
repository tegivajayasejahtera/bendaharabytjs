<script lang="ts">
  import Icon from '$lib/ui/Icon.svelte';
  import Button from '$lib/ui/Button.svelte';
  import ReceiptThumb from './ReceiptThumb.svelte';
  import ReceiptViewer from './ReceiptViewer.svelte';
  import { MAX_RECEIPTS_PER_TX } from './compress';
  import { receiptsOf, addReceipt, ReceiptError } from '$lib/actions/receipt';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { haptic } from '$lib/motion/haptics';
  import { t } from '$lib/i18n/lang.svelte';

  let { txId, editable = false }: { txId: string; editable?: boolean } = $props();
  const list = $derived(ledger.rev >= 0 ? receiptsOf(txId) : []);
  const full = $derived(list.length >= MAX_RECEIPTS_PER_TX);
  let busy = $state(false);
  let error = $state('');
  let viewer = $state(false);
  let vi = $state(0);
  let cam: HTMLInputElement | undefined = $state();
  let gal: HTMLInputElement | undefined = $state();

  async function onfiles(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const files = [...(el.files ?? [])];
    el.value = '';
    if (!files.length) return;
    error = '';
    busy = true;
    try {
      for (const f of files) {
        if (receiptsOf(txId).length >= MAX_RECEIPTS_PER_TX) {
          error = t('Maksimal 3 foto struk per transaksi.', 'At most 3 receipt photos per transaction.');
          haptic('error');
          break;
        }
        try {
          await addReceipt(txId, f);
          haptic('success');
        } catch (err) {
          error = err instanceof ReceiptError ? err.message : t('Gagal menambahkan foto.', 'Photo could not be added.');
          haptic('error');
          toast(error, { tone: 'error' });
          break;
        }
      }
    } finally {
      busy = false;
    }
  }
  function open(i: number) {
    vi = i;
    viewer = true;
  }
</script>

{#if list.length || editable}
  <div class="rs" data-testid="receipt-strip">
    <span class="bd-label">{t('Foto struk', 'Receipt photos')}</span>
    <div class="rs__row">
      {#each list as r, i (r.id)}<ReceiptThumb receipt={r} onopen={() => open(i)} />{/each}
      {#if editable}
        <div class="rs__add">
          <Button size="sm" icon="camera" disabled={full || busy} loading={busy} onclick={() => cam?.click()}>{t('Ambil foto struk', 'Add photo')}</Button>
          <Button size="sm" variant="ghost" icon="image" disabled={full || busy} onclick={() => gal?.click()}>{t('Pilih dari galeri', 'Choose from gallery')}</Button>
        </div>
      {/if}
    </div>
    {#if editable}
      <input bind:this={cam} type="file" accept="image/*" capture="environment" hidden onchange={onfiles} data-testid="receipt-camera" />
      <input bind:this={gal} type="file" accept="image/*" multiple hidden onchange={onfiles} data-testid="receipt-gallery" />
      {#if full && !error}<span class="bd-help">{t('Maksimal 3 foto struk per transaksi.', 'At most 3 receipt photos per transaction.')}</span>{/if}
      {#if busy}<span class="bd-help" role="status">{t('Mengurangi ukuran berkas foto…', 'Compressing photo…')}</span>{/if}
      {#if error}<span class="bd-error" role="alert">{error}</span>{/if}
    {/if}
  </div>
  <ReceiptViewer receipts={list} bind:index={vi} bind:open={viewer} {editable} />
{/if}

<style>
  .rs {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .rs__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  /* The two receipt actions share one full-width row instead of stacking (2026-12-12);
     thumbnails still wrap above it, and the actions stay side by side at every width. */
  .rs__add {
    display: flex;
    flex-direction: row;
    align-items: center;
    flex: 1 1 100%;
    gap: var(--space-2);
    min-width: 0;
  }
  .rs__add :global(.bd-btn) {
    flex: 1 1 0;
    min-width: 0;
    padding: 0 var(--space-2);
  }
</style>
