// Feature slot registry (SPEC §7.5). Core renders feature-owned components by folder/name and
// falls back to a skeleton when a slot is not registered.
//
// Imports are explicit on purpose: an eager `import.meta.glob('./*/index.ts')` pulled every
// feature module (dashboard, budgets, cards, export, loans, …) into the shell chunk, so even
// the login page downloaded ~100 JS chunks. Keep this list to components actually exposed
// through a slot, and put heavy slots in LOADERS so they stay out of the initial bundle.
import type { Component } from 'svelte';
import TagPicker from './tags/TagPicker.svelte';
import ReceiptStrip from './receipts/ReceiptStrip.svelte';

const COMPONENTS: Record<string, Record<string, Component<any>>> = {
  tags: { TagPicker },
  receipts: { ReceiptStrip }
};

const LOADERS: Record<string, Record<string, () => Promise<Component<any>>>> = {
  stats: {
    StatsView: () => import('./stats/StatsView.svelte').then((m) => m.default as Component<any>)
  }
};

export function featureComponent(folder: string, name: string): Component<any> | undefined {
  const c = COMPONENTS[folder]?.[name];
  return typeof c === 'function' ? c : undefined;
}

/** Async slot loader for heavier feature components (render behind {#await}). */
export function featureLoader(folder: string, name: string): (() => Promise<Component<any>>) | undefined {
  return LOADERS[folder]?.[name];
}
