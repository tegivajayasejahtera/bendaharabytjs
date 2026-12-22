<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { page } from '$app/state';
  import { base } from '$app/paths';
  import { goto, replaceState } from '$app/navigation';
  import Button from '$lib/ui/Button.svelte';
  import Meter from '$lib/ui/Meter.svelte';
  import Mark from '$lib/ui/Mark.svelte';
  import Skeleton from '$lib/ui/Skeleton.svelte';
  import Step01 from './steps/Step01Mode.svelte';
  import Step02 from './steps/Step02Members.svelte';
  import Step03 from './steps/Step03Accounts.svelte';
  import Step04 from './steps/Step04Cards.svelte';
  import Step05 from './steps/Step05Loans.svelte';
  import Step06 from './steps/Step06Categories.svelte';
  import Step07 from './steps/Step07Budgets.svelte';
  import Step08 from './steps/Step08Recurring.svelte';
  import Step09 from './steps/Step09Goals.svelte';
  import Step10 from './steps/Step10Done.svelte';
  import { STEP_TITLES, STEP_TITLES_EN, OPTIONAL_STEPS } from './shared';
  import { markSecondMemberOnboardingDone, setupByMember } from './onboarding';
  import { metaGet, metaSet } from '$lib/db/idb';
  import { repo } from '$lib/db/repo';
  import { ledger } from '$lib/stores/ledger.svelte';
  import { session } from '$lib/stores/session.svelte';
  import { toast } from '$lib/stores/ui.svelte';
  import { celebrate } from '$lib/motion/confetti';
  import { haptic } from '$lib/motion/haptics';
  import { flyIn } from '$lib/motion/transitions';
  import { clearDraft, readDraft, writeDraft } from '$lib/features/drafts/drafts';
  import { isDraftExpired } from '$lib/features/drafts/snapshot';
  import { t } from '$lib/i18n/lang.svelte';

  interface WizardDraft {
    step: number;
    data: Record<number, unknown>;
  }
  /** Form-draft key (feedback 11): the wizard resumes mid-setup after a reload or crash. */
  const WIZARD_DRAFT = 'wizard';

  const STEPS = [Step01, Step02, Step03, Step04, Step05, Step06, Step07, Step08, Step09, Step10];
  /** Second-member review: same steps as edit mode, but finishing records onboarding_done and lands on Beranda. */
  const sambutan = $derived(page.url.searchParams.has('sambutan'));
  const edit = $derived(page.url.searchParams.has('ulang') || sambutan);
  /** The review starts on Anggota so the new member sets up her own identity first (2026-12-12). */
  const first = $derived(sambutan ? 2 : edit ? 3 : 1);
  const last = $derived(edit ? 9 : 10);

  let loaded = $state(false);
  let step = $state(1);
  let dir = $state(1);
  let draft = $state<WizardDraft>({ step: 1, data: {} });
  /** A stored draft was applied: the header offers "Mulai dari awal". */
  let restored = $state(false);
  /** Snapshot of the untouched form; a draft is only written once the member changes something. */
  let baseline = $state('');
  let ref = $state<{ validate: () => string | null; commit: () => Promise<void> } | undefined>();
  let busy = $state(false);
  let error = $state('');
  const total = $derived(last - first + 1);
  // Clamped: before onMount resolves the step, edit/review mode would otherwise show "Langkah -1".
  const pos = $derived(Math.min(total, Math.max(1, step - first + 1)));
  const authorName = $derived(ledger.member(setupByMember())?.display_name ?? '');

  /** Stored draft, migrating the pre-drafts meta.wizard_draft row once so no setup is lost. */
  async function loadDraft(): Promise<WizardDraft | null> {
    const row = await readDraft<WizardDraft>(WIZARD_DRAFT);
    if (row) {
      if (!isDraftExpired(row.saved_at)) return row.value;
      // Stale (older than 30 days): never resume an abandoned setup.
      clearDraft(WIZARD_DRAFT);
    }
    try {
      const old = await metaGet<WizardDraft>('wizard_draft');
      if (old && typeof old.step === 'number') {
        const migrated: WizardDraft = { step: old.step, data: old.data ?? {} };
        writeDraft(WIZARD_DRAFT, migrated, 0);
        void metaSet('wizard_draft', null);
        return migrated;
      }
    } catch {
      /* database not open yet */
    }
    return null;
  }

  onMount(async () => {
    // Edit/review mode re-reads the household rows; a setup draft only belongs to the first run.
    const saved = edit ? null : await loadDraft();
    // Clamp the resumed step (and a ?step= deep link) to the steps this mode actually shows.
    const q = Number(page.url.searchParams.get('step'));
    const wanted = q >= 1 && q <= 10 ? q : edit ? first : (saved?.step ?? first);
    step = Math.min(last, Math.max(first, wanted));
    draft = { step, data: saved?.data ?? {} };
    restored = !!saved;
    loaded = true;
    // Baseline is taken after the first step mounts (it writes its defaults through bind:data), so
    // merely opening the wizard never creates a draft.
    await tick();
    baseline = JSON.stringify($state.snapshot(draft.data));
  });

  // Write on every change; 120 ms keeps an immediate reload from losing the last keystrokes, and
  // pagehide/visibilitychange flush the pending snapshot (drafts.ts). Edit/review mode already has
  // the household rows, so it keeps no draft.
  $effect(() => {
    if (edit || !loaded || !baseline) return;
    const data = $state.snapshot(draft.data) as Record<number, unknown>;
    const json = JSON.stringify(data);
    if (json === baseline && step === first) return;
    writeDraft(WIZARD_DRAFT, { step, data }, 120);
  });

  /** "Mulai dari awal": drop the stored draft and restart the wizard at its first step. */
  async function startOver() {
    clearDraft(WIZARD_DRAFT);
    void metaSet('wizard_draft', null);
    restored = false;
    draft = { step: first, data: {} };
    setStep(first);
    await tick();
    baseline = JSON.stringify($state.snapshot(draft.data));
    // A step remount may have queued a default snapshot while ticking; drop it for good.
    clearDraft(WIZARD_DRAFT);
  }

  function setStep(n: number) {
    dir = n > step ? 1 : -1;
    step = n;
    error = '';
    draft.step = n;
    try {
      // Keep every other query flag intact, so ?ulang=1 and ?sambutan=1 survive step navigation.
      const url = new URL(page.url);
      url.searchParams.set('step', String(n));
      replaceState(url.pathname + url.search, page.state);
    } catch {
      /* router not ready */
    }
    window.scrollTo({ top: 0 });
  }

  async function next(skip = false) {
    if (busy) return;
    error = '';
    if (!skip) {
      const e = ref?.validate() ?? null;
      if (e) {
        error = e;
        haptic('error');
        return;
      }
    }
    busy = true;
    try {
      if (!skip) await ref?.commit();
      delete draft.data[step];
      if (step >= last) await finish();
      else setStep(step + 1);
    } catch (e) {
      toast(e instanceof Error ? e.message : t('Gagal menyimpan langkah ini.', 'Could not save this step.'), { tone: 'error' });
    } finally {
      busy = false;
    }
  }

  async function finish() {
    if (sambutan) return finishReview();
    if (edit) {
      clearDraft(WIZARD_DRAFT);
      void metaSet('wizard_draft', null);
      toast(t('Perubahan tersimpan', 'Changes saved'), { tone: 'success' });
      await goto(base + '/pengaturan');
      return;
    }
    const l = ledger.ledger;
    if (l) {
      if (session.memberId) {
        await repo.save('settings', {
          id: 'L:setup_by',
          member_id: null,
          key: 'setup_by',
          value: session.memberId
        });
      }
      await repo.save('ledgers', { id: l.id, setup_completed_at: new Date().toISOString() });
    }
    try {
      await navigator.storage?.persist?.();
    } catch {
      /* ignore */
    }
    clearDraft(WIZARD_DRAFT);
    void metaSet('wizard_draft', null);
    await goto(base + '/', { replaceState: true });
    void celebrate();
  }

  /** Sambutan mode: record the review (once per member) without writing setup_completed_at again. */
  async function finishReview() {
    busy = true;
    try {
      await markSecondMemberOnboardingDone();
      clearDraft(WIZARD_DRAFT);
      void metaSet('wizard_draft', null);
      toast(t('Panduan selesai', 'Guide finished'), { tone: 'success' });
      await goto(base + '/', { replaceState: true });
      void celebrate();
    } catch (e) {
      toast(e instanceof Error ? e.message : t('Gagal menyimpan panduan.', 'Could not save the guide.'), { tone: 'error' });
    } finally {
      busy = false;
    }
  }

  /** Sambutan mode: leave the review from any step without walking the remaining ones. */
  async function skipReview() {
    if (busy) return;
    await finishReview();
  }

  const StepComp = $derived(STEPS[step - 1]);
</script>

<div class="wz">
  <header class="wz-head">
    <div class="bd-row" style="justify-content:space-between">
      <h1 class="bd-header__title" style="font-size:var(--text-h5-size)"><Mark size={24} /><span>{sambutan ? t('Panduan anggota baru', 'Welcome guide') : t('Mulai Bendahara', 'Get started with Bendahara')}</span></h1>
      <span class="bd-caption" data-testid="wizard-progress">{t('Langkah ' + pos + ' dari ' + total, 'Step ' + pos + ' of ' + total)}</span>
    </div>
    <Meter value={pos} max={total} label={t('Kemajuan panduan', 'Guide progress')} />
    {#if restored}
      <div class="wz-draft" data-testid="wizard-draft-banner" role="status">
        <span>{t('Panduan dilanjutkan dari draf', 'Resuming from the previous step')}</span>
        <button type="button" class="wz-draft__reset" onclick={startOver} data-testid="wizard-draft-reset">{t('Mulai dari awal', 'Start from scratch')}</button>
      </div>
    {/if}
    {#if sambutan}
      <p class="bd-muted" style="margin:0;font-size:var(--text-sm-size)" data-testid="wizard-sambutan-note">
        {t('Data rumah tangga' + (authorName ? ' dari ' + authorName : '') + ' sudah ada. Isi profil terlebih dahulu. Setelah itu, periksa datanya. Tidak ada data yang dihapus.', 'The household data' + (authorName ? ' from ' + authorName : '') + ' is already here. Set up your identity first, then check the data — nothing is deleted.')}
      </p>
    {/if}
    <h2 class="bd-section-title" data-testid="wizard-title">{t(STEP_TITLES[step - 1], STEP_TITLES_EN[step - 1])}</h2>
  </header>

  <div class="wz-body">
    {#if !loaded || !ledger.ledger}
      <Skeleton variant="title" /><Skeleton variant="block" /><Skeleton variant="text" />
    {:else}
      {#key step}
        <div in:flyIn={{ x: dir * 24, y: 0, duration: 240 }}>
          <StepComp bind:this={ref} bind:data={draft.data[step] as never} />
        </div>
      {/key}
      {#if error}<div class="bd-error" role="alert" style="margin-top:var(--space-3)" data-testid="wizard-error">{error}</div>{/if}
    {/if}
  </div>

  <footer class="wz-foot">
    <Button variant="ghost" onclick={() => setStep(step - 1)} disabled={step <= first || busy} data-testid="wizard-back">{t('Kembali', 'Back')}</Button>
    <span class="bd-spacer"></span>
    {#if OPTIONAL_STEPS.has(step) && !sambutan}<Button variant="ghost" onclick={() => next(true)} disabled={busy} data-testid="wizard-skip">{t('Lewati', 'Skip')}</Button>{/if}
    {#if sambutan}<Button variant="ghost" onclick={skipReview} disabled={busy} data-testid="wizard-skip-onboarding">{t('Lewati panduan', 'Skip guide')}</Button>{/if}
    <Button variant="primary" loading={busy} onclick={() => next(false)} data-testid="wizard-next">{step === 10 ? t('Mulai pakai', 'Start using') : step === last ? t('Selesai', 'Done') : t('Lanjut', 'Continue')}</Button>
  </footer>
</div>

<style>
  /* Calm "resumed" note above the step: information plus one tap to start over. */
  .wz-draft {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-md);
    background: var(--color-accent-subtle);
    font-size: var(--text-sm-size);
    color: var(--color-text-muted);
  }
  .wz-draft__reset {
    flex: none;
    min-height: var(--bd-touch);
    padding: 0 var(--space-1);
    font: inherit;
    font-weight: 600;
    color: var(--color-accent-text);
    background: none;
    border: 0;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .wz {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    min-height: calc(100dvh - var(--space-5) * 2);
  }
  .wz-head {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding-top: var(--bd-safe-top);
  }
  .wz-body {
    flex: 1;
  }
  .wz-foot {
    position: sticky;
    bottom: 0;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-3) 0 max(var(--space-3), var(--bd-safe-bottom));
    background: var(--color-canvas);
    border-top: var(--border-width) solid var(--color-border);
    margin: 0 calc(var(--space-4) * -1);
    padding-left: var(--space-4);
    padding-right: var(--space-4);
  }
</style>
