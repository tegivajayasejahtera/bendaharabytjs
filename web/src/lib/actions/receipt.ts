// Receipt photos (SPEC §8.16): compress on device, keep the blob in IndexedDB, upload through the sync engine.
import { base } from '$app/paths';
import { repo } from '$lib/db/repo';
import { putReceiptBlob, getReceiptBlob, deleteReceiptBlob } from '$lib/db/idb';
import { sync } from '$lib/sync/engine';
import { uuidv7 } from '$domain/uuid.js';
import { ledger } from '$lib/stores/ledger.svelte';
import { session } from '$lib/stores/session.svelte';
import { compressReceipt, MAX_RECEIPTS_PER_TX, CompressError } from '$lib/features/receipts/compress';
import type { Receipt } from '$lib/api/types';

export class ReceiptError extends Error {}

export function receiptsOf(txId: string): Receipt[] {
  return ledger.receipts.filter((r) => r.tx_id === txId).sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
}

async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function addReceipt(txId: string, file: Blob): Promise<Receipt> {
  if (receiptsOf(txId).length >= MAX_RECEIPTS_PER_TX) throw new ReceiptError('Tambahkan paling banyak 3 foto struk per transaksi.');
  let c;
  try {
    c = await compressReceipt(file);
  } catch (e) {
    throw new ReceiptError(e instanceof CompressError ? e.message : 'Foto tidak bisa diproses.');
  }
  const id = uuidv7();
  const sha = await sha256Hex(c.blob);
  const now = new Date().toISOString();
  await putReceiptBlob({ id, tx_id: txId, blob: c.blob, mime: c.mime, width: c.width, height: c.height, sha256: sha, state: 'pending', attempts: 0, at: now });
  const row = {
    id, ledger_id: session.ledgerId, tx_id: txId, mime: c.mime, bytes: c.bytes, width: c.width, height: c.height, sha256: sha,
    version: 0, created_at: now, created_by: session.memberId, updated_at: now, updated_by: session.memberId, deleted_at: null, _local: true
  };
  await repo.putLocal('receipts', row as never);
  sync.schedule();
  return row as unknown as Receipt;
}

export async function removeReceipt(r: Receipt): Promise<void> {
  await repo.remove('receipts', r.id);
  await deleteReceiptBlob(r.id);
}

export function receiptNetworkUrl(r: Pick<Receipt, 'id'>): string {
  return base + '/api/receipts/' + r.id + '/file';
}

/** Local blob first (offline / not yet uploaded), then the server URL (served from the SW cache when seen before). */
export async function receiptSrc(r: Receipt): Promise<{ url: string; local: boolean; revoke: () => void }> {
  const b = await getReceiptBlob(r.id);
  if (b?.blob) {
    const url = URL.createObjectURL(b.blob);
    return { url, local: true, revoke: () => URL.revokeObjectURL(url) };
  }
  return { url: receiptNetworkUrl(r), local: false, revoke: () => {} };
}


