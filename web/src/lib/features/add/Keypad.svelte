<script lang="ts">
  import { haptic } from '$lib/motion/haptics';
  import Icon from '$lib/ui/Icon.svelte';
  import { t } from '$lib/i18n/lang.svelte';
  let { onkey, decimals = false }: { onkey: (k: string) => void; decimals?: boolean } = $props();

  let timer: ReturnType<typeof setTimeout> | null = null;
  let cleared = false;
  function press(k: string) {
    haptic('key');
    onkey(k);
  }
  function backDown() {
    cleared = false;
    timer = setTimeout(() => {
      cleared = true;
      haptic('tick');
      onkey('clear');
    }, 500);
  }
  function backUp() {
    if (timer) clearTimeout(timer);
    timer = null;
  }
  function backClick() {
    if (cleared) {
      cleared = false;
      return;
    }
    press('back');
  }
</script>

<div class="bd-keypad" role="group" aria-label={t('Papan angka', 'Number pad')}>
  {#each [['7', '8', '9', '/'], ['4', '5', '6', '*'], ['1', '2', '3', '-']] as row (row[0])}
    {#each row as k (k)}
      <button type="button" class="bd-key {'+-*/'.includes(k) ? 'bd-key--op' : ''}" data-testid="key-{k}" aria-label={k === '/' ? t('bagi', 'divide by') : k === '*' ? t('kali', 'times') : k === '-' ? t('kurang', 'minus') : k} onclick={() => press(k)}>
        {k === '/' ? '\u00f7' : k === '*' ? '\u00d7' : k === '-' ? '\u2212' : k}
      </button>
    {/each}
  {/each}
  <button type="button" class="bd-key" data-testid="key-000" aria-label={decimals ? t('koma', 'decimal point') : t('000 — tiga nol', '000 — triple zero')} onclick={() => press('000')}>{decimals ? ',' : '000'}</button>
  <button type="button" class="bd-key" data-testid="key-0" onclick={() => press('0')}>0</button>
  <button
    type="button" class="bd-key" data-testid="key-back" aria-label={t('Hapus angka', 'Delete digit')}
    onpointerdown={backDown} onpointerup={backUp} onpointerleave={backUp} onpointercancel={backUp} onclick={backClick} oncontextmenu={(e) => e.preventDefault()}
  ><Icon name="backspace" /></button>
  <button type="button" class="bd-key bd-key--op" data-testid="key-+" aria-label={t('tambah', 'plus')} onclick={() => press('+')}>+</button>
</div>
