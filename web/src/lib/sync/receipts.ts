// Receipt upload (SPEC §6.4 "Receipts", §5.3.4). Blobs live in receipt_blobs until uploaded.
import { api, ApiError } from '$lib/api/client';
import { getDb, receiptBlobsPending, putReceiptBlob, conflictPut } from '$lib/db/idb';
import { ledger } from '$lib/stores/ledger.svelte';
import { uuidv7 } from '$domain/uuid.js';
import type { Receipt, ReceiptBlob, Transaction } from '$lib/api/types';

const BLOB_KEEP_MS = 60 * 86400000;

export async function uploadPendingReceipts(): Promise<void> {
  const db = await getDb();
  const pending = await receiptBlobsPending();
  for (const b of pending) {
    const tx = (await db.get('transactions', b.tx_id)) as Transaction | undefined;
    if (!tx || (tx.version ?? 0) <= 0 || (tx._pending ?? 0) > 0) continue; // transaction not on the server yet
    const form = new FormData();
    form.append('id', b.id);
    form.append('tx_id', b.tx_id);
    form.append('width', String(b.width));
    form.append('height', String(b.height));
    form.append('file', b.blob, b.id + '.' + (b.mime.split('/')[1] === 'jpeg' ? 'jpg' : b.mime.split('/')[1]));
    try {
      const row = await api<Receipt>('/receipts', { method: 'POST', form, timeoutMs: 30000 });
      await db.put('receipts', row);
      ledger.apply('receipts', [row], []);
      await putReceiptBlob({ ...b, state: 'uploaded', attempts: b.attempts + 1 } as ReceiptBlob);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.status === 0 || e.status >= 500 || e.auth) throw e;
      if (e.code === 'tx_missing') continue;
      // too_many / too_large / unsupported_type / anything else: drop the blob and surface it
      await db.delete('receipt_blobs', b.id);
      await db.delete('receipts', b.id);
      ledger.apply('receipts', [], [b.id]);
      await conflictPut({ op_id: uuidv7(), kind: 'rejected', entity: 'receipts', id: b.id, op: 'upsert', mine: null, server: null, code: e.code, error: e.message, at: new Date().toISOString() });
    }
  }
  // age out cached blobs
  const all = (await db.getAll('receipt_blobs')) as ReceiptBlob[];
  const cutoff = Date.now() - BLOB_KEEP_MS;
  for (const b of all) if (b.state === 'uploaded' && new Date(b.at).getTime() < cutoff) await db.delete('receipt_blobs', b.id);
}
