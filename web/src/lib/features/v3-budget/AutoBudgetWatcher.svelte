<script lang="ts">
  // Always-mounted reactive watcher: keeps 50/30/20 category caps in sync with cycle income when
  // the ledger uses the balanced budget method. Debounced so repo writes settle before re-running.
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { boot } from '$lib/boot.svelte';
  import { canEditLedgerSettings } from '$lib/features/v3-wealth/shared';
  import { runAutoBudget } from './autoBudgetRun';

  const DEBOUNCE_MS = 450;

  $effect(() => {
    const ready = ledger.ready;
    const setup = ledger.setupDone;
    const bootStatus = boot.status;
    const method = ledger.setting<string>('budget_method');
    const rev = ledger.rev;
    const today = session.today;
    const space = session.ledgerId;
    const canEdit = canEditLedgerSettings();
    void rev; void today; void space;
    if (!ready || !setup || bootStatus !== 'ready' || !canEdit || method !== 'balanced') return;
    const timer = setTimeout(() => {
      void runAutoBudget().catch(() => {});
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  });
</script>
