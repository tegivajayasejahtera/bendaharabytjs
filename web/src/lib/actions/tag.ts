// Tags (SPEC §8.15). Deleting a tag also removes its id from every transaction that carries it.
import { repo } from '$lib/db/repo';
import { toast } from '$lib/stores/ui.svelte';
import { ledger } from '$lib/stores/ledger.svelte';
import { foldText } from '$lib/i18n/format';
import { writable } from '$lib/features/cards/build';
import type { Tag } from '$lib/api/types';

export const TAG_MAX_LEN = 30;

export function findTagByName(name: string): Tag | undefined {
  const n = foldText(name.trim());
  return ledger.tags.find((t) => foldText(t.name) === n);
}

/** Existing tag with that name (case-insensitive) or a new one. */
export async function ensureTag(name: string, colour = 'cat-3'): Promise<Tag> {
  const clean = name.trim().replace(/^#/, '').slice(0, TAG_MAX_LEN);
  const found = findTagByName(clean);
  if (found) return found;
  return (await repo.save('tags', { name: clean, colour })) as Tag;
}

export async function renameTag(tag: Tag, name: string): Promise<string | null> {
  const clean = name.trim().replace(/^#/, '').slice(0, TAG_MAX_LEN);
  if (!clean) return 'Nama tag wajib diisi.';
  const other = findTagByName(clean);
  if (other && other.id !== tag.id) return 'Tag dengan nama itu sudah ada.';
  await repo.save('tags', { ...writable(tag), name: clean });
  return null;
}

export async function recolourTag(tag: Tag, colour: string): Promise<void> {
  await repo.save('tags', { ...writable(tag), colour });
}

export async function deleteTag(tag: Tag): Promise<void> {
  const affected = ledger.transactions.filter((t) => t.tag_ids.includes(tag.id));
  await repo.batch([
    { entity: 'tags', id: tag.id, delete: true },
    ...affected.map((t) => ({ entity: 'transactions' as const, id: t.id, data: { ...writable(t), tag_ids: t.tag_ids.filter((x) => x !== tag.id) } }))
  ]);
  toast('Tag "' + tag.name + '" dihapus', { tone: 'info' });
}

export interface TagStat { tag: Tag; count: number; total: number }
export function tagStats(): TagStat[] {
  const m = new Map<string, TagStat>();
  for (const t of ledger.tags) m.set(t.id, { tag: t, count: 0, total: 0 });
  for (const tx of ledger.transactions) {
    for (const id of tx.tag_ids) {
      const s = m.get(id);
      if (!s) continue;
      s.count++;
      if (tx.kind === 'expense') s.total += tx.base_amount;
    }
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.tag.name.localeCompare(b.tag.name, 'id'));
}
