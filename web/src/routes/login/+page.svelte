<script lang="ts">
  import { base } from '$app/paths';
  import { api, ApiError } from '$lib/api/client';
  import { t } from '$lib/i18n/lang.svelte';
  import Icon from '$lib/ui/Icon.svelte';

  type Mode = 'login' | 'register';

  let mode = $state<Mode>('login');
  let email = $state('');
  let password = $state('');
  let name = $state('');
  let error = $state('');
  let busy = $state(false);

  function setMode(next: Mode) {
    if (busy || mode === next) return;
    mode = next;
    error = '';
  }

  function errorText(err: ApiError): string {
    if (err.status === 0) return t('Tidak dapat terhubung ke server. Coba lagi.', 'Cannot connect to the server. Try again.');
    if (err.status === 401) return mode === 'login' ? t('Email atau kata sandi salah.', 'Incorrect email or password.') : err.message;
    if (err.status === 409) return t('Email sudah terdaftar. Coba masuk.', 'Email is already registered. Try signing in.');
    if (err.status === 429) return t('Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.', 'Too many attempts. Wait a moment and try again.');
    if (err.status === 423) return t('Akun sedang terkunci. Coba lagi nanti.', 'Account is locked. Try again later.');
    return err.message || t('Terjadi kesalahan. Coba lagi.', 'Something went wrong. Try again.');
  }

  async function submit(e: Event) {
    e.preventDefault();
    if (busy) return;
    error = '';
    const em = email.trim().toLowerCase();
    if (!em || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) {
      error = t('Masukkan alamat email yang valid.', 'Enter a valid email address.');
      return;
    }
    if (!password) {
      error = t('Kata sandi wajib diisi.', 'Password is required.');
      return;
    }
    if (mode === 'register') {
      if (!name.trim()) {
        error = t('Nama wajib diisi.', 'Name is required.');
        return;
      }
      if (password.length < 8) {
        error = t('Kata sandi minimal 8 karakter.', 'Password must be at least 8 characters.');
        return;
      }
    }
    busy = true;
    try {
      if (mode === 'register') {
        await api('/auth/register', { method: 'POST', body: { email: em, password, name: name.trim() } });
      } else {
        await api('/auth/login', { method: 'POST', body: { email: em, password } });
      }
      // Full reload so boot starts cleanly with the new session cookie.
      location.assign(base + '/');
    } catch (err) {
      error = err instanceof ApiError ? errorText(err) : t('Tidak dapat terhubung ke server. Coba lagi.', 'Cannot connect to the server. Try again.');
      busy = false;
    }
  }
</script>

<svelte:head><title>{t('Masuk — Bendahara', 'Sign in — Bendahara')}</title></svelte:head>

<div class="auth">
  <aside class="auth__brand">
    <a class="auth__logo" href="{base}/login" aria-label="Bendahara">
      <span class="auth__glyph" aria-hidden="true"><Icon name="wallet" /></span>
      <span class="auth__word">Bendahara</span>
    </a>

    <div class="auth__pitch">
      <span class="auth__eyebrow">{t('Pribadi · Pasangan · Bisnis', 'Personal · Couple · Business')}</span>
      <h1 class="auth__headline">{t('Catatan keuangan yang rapi, di satu tempat.', 'Tidy financial records, all in one place.')}</h1>
      <p class="auth__lead">
        {t('Catat pengeluaran harian, atur anggaran, pantau tujuan, dan kelola ruang bersama pasangan atau tim bisnis.', 'Record daily spending, set budgets, track goals, and manage shared spaces with your partner or business team.')}
      </p>
      <ul class="auth__points">
        <li>
          <span class="auth__pico" aria-hidden="true"><Icon name="receipt" size="sm" /></span>
          <span><strong>{t('Catat cepat', 'Quick entry')}</strong><small>{t('Pengeluaran, pemasukan, dan transfer dalam beberapa ketukan.', 'Expenses, income, and transfers in a few taps.')}</small></span>
        </li>
        <li>
          <span class="auth__pico" aria-hidden="true"><Icon name="target" size="sm" /></span>
          <span><strong>{t('Anggaran & tujuan', 'Budgets & goals')}</strong><small>{t('Lihat sisa anggaran dan kemajuan tabungan tiap bulan.', 'See remaining budget and savings progress each month.')}</small></span>
        </li>
        <li>
          <span class="auth__pico" aria-hidden="true"><Icon name="users" size="sm" /></span>
          <span><strong>{t('Ruang terpisah', 'Separate spaces')}</strong><small>{t('Satu akun untuk ruang pribadi, pasangan, dan bisnis.', 'One account for personal, couple, and business spaces.')}</small></span>
        </li>
      </ul>
    </div>

    <p class="auth__foot">{t('Pratinjau privat · Data tersimpan di server kamu sendiri.', 'Private preview · Data stays on your own server.')}</p>
  </aside>

  <main id="main" tabindex="-1" class="auth__panel">
    <div class="auth__card">
      <div class="auth__tabs" role="tablist" aria-label={t('Pilih masuk atau daftar', 'Choose sign in or sign up')}>
        <button
          type="button"
          role="tab"
          class="auth__tab"
          aria-selected={mode === 'login'}
          onclick={() => setMode('login')}
        >{t('Masuk', 'Sign in')}</button>
        <button
          type="button"
          role="tab"
          class="auth__tab"
          aria-selected={mode === 'register'}
          onclick={() => setMode('register')}
        >{t('Daftar', 'Sign up')}</button>
      </div>

      <h2 class="auth__title">{mode === 'login' ? t('Selamat datang kembali', 'Welcome back') : t('Buat akun baru', 'Create a new account')}</h2>
      <p class="auth__sub">
        {mode === 'login'
          ? t('Masuk dengan email dan kata sandi untuk membuka ruang keuanganmu.', 'Sign in with your email and password to open your financial space.')
          : t('Daftar untuk mulai mencatat. Kamu bisa membuat atau bergabung ke ruang lain setelah masuk.', 'Sign up to start recording. You can create or join other spaces after signing in.')}
      </p>

      <form class="auth__form" onsubmit={submit} novalidate>
        {#if mode === 'register'}
          <div class="bd-field">
            <label class="bd-label" for="auth-name">{t('Nama', 'Name')}</label>
            <input
              id="auth-name"
              class="bd-input"
              type="text"
              name="name"
              autocomplete="name"
              placeholder={t('Nama kamu', 'Your name')}
              maxlength="60"
              bind:value={name}
              oninput={() => (error = '')}
              disabled={busy}
            />
          </div>
        {/if}

        <div class="bd-field">
          <label class="bd-label" for="auth-email">Email</label>
          <input
            id="auth-email"
            class="bd-input"
            type="email"
            name="email"
            inputmode="email"
            placeholder={t('nama@contoh.com', 'name@example.com')}
            autocomplete="username"
            bind:value={email}
            oninput={() => (error = '')}
            disabled={busy}
          />
        </div>

        <div class="bd-field">
          <label class="bd-label" for="auth-password">{t('Kata sandi', 'Password')}</label>
          <input
            id="auth-password"
            class="bd-input"
            type="password"
            name="password"
            autocomplete={mode === 'login' ? 'current-password' : 'new-password'}
            placeholder={mode === 'login' ? t('Kata sandi kamu', 'Your password') : t('Minimal 8 karakter', 'At least 8 characters')}
            bind:value={password}
            oninput={() => (error = '')}
            disabled={busy}
          />
          {#if mode === 'register'}
            <span class="bd-help">{t('Gunakan minimal 8 karakter.', 'Use at least 8 characters.')}</span>
          {/if}
        </div>

        {#if error}
          <div class="auth__error" role="alert">
            <Icon name="error" size="sm" /><span>{error}</span>
          </div>
        {/if}

        <button type="submit" class="bd-btn bd-btn--primary bd-btn--lg bd-btn--block auth__submit" disabled={busy}>
          {#if busy}<span class="bd-spinner" aria-hidden="true"></span>{/if}
          {busy ? t('Memproses…', 'Processing…') : mode === 'login' ? t('Masuk', 'Sign in') : t('Daftar', 'Sign up')}
        </button>
      </form>

      <p class="auth__switch">
        {#if mode === 'login'}
          {t('Belum punya akun?', "Don't have an account?")} <button type="button" class="auth__link" onclick={() => setMode('register')}>{t('Daftar di sini', 'Sign up here')}</button>
        {:else}
          {t('Sudah punya akun?', 'Already have an account?')} <button type="button" class="auth__link" onclick={() => setMode('login')}>{t('Masuk di sini', 'Sign in here')}</button>
        {/if}
      </p>

      <p class="auth__note">
        {t('Pratinjau privat. Akun hanya untuk pemakaian pribadi dan tim yang diundang. Jangan gunakan kata sandi yang sama dengan akun lain.', 'Private preview. Accounts are for personal use and invited teams only. Do not reuse a password from another account.')}
      </p>
    </div>
  </main>
</div>

<style>
  .auth {
    min-height: 100dvh;
    display: grid;
    grid-template-columns: 1fr;
    background: var(--color-canvas);
  }

  .auth__brand {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
    padding: var(--space-5);
    background: radial-gradient(110% 70% at 0% 0%, rgba(47, 111, 235, 0.38), transparent 62%),
      linear-gradient(165deg, #111111 0%, #0f1626 55%, #111111 100%);
    color: #ffffff;
    overflow: hidden;
  }

  .auth__logo {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    align-self: flex-start;
    color: #ffffff;
    text-decoration: none;
  }

  .auth__glyph {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    border-radius: var(--radius-md);
    background: linear-gradient(135deg, var(--color-accent) 0%, #6b9bff 100%);
    color: #ffffff;
    box-shadow: 0 8px 22px rgba(47, 111, 235, 0.4);
  }

  .auth__glyph :global(.bd-icon) {
    width: 20px;
    height: 20px;
  }

  .auth__word {
    font-family: var(--font-display);
    font-size: var(--text-h5-size);
    font-weight: 700;
    letter-spacing: -0.01em;
  }

  .auth__pitch {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    max-width: 480px;
    padding: var(--space-5) 0;
  }

  .auth__eyebrow {
    font-size: var(--text-caption-size);
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--bd-rail-muted);
  }

  .auth__headline {
    margin: 0;
    color: #ffffff;
    font-family: var(--font-display);
    font-size: var(--text-h3-size);
    line-height: var(--text-h3-line);
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  .auth__lead {
    margin: 0;
    color: rgba(255, 255, 255, 0.72);
    font-size: var(--text-body-size);
    line-height: var(--text-body-line);
  }

  .auth__points {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: var(--space-3) 0 0;
    padding: 0;
    list-style: none;
  }

  .auth__points li {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
  }

  .auth__pico {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 32px;
    height: 32px;
    border-radius: var(--radius-md);
    background: rgba(47, 111, 235, 0.28);
    border: 1px solid var(--bd-rail-border);
    color: #ffffff;
  }

  .auth__points strong {
    display: block;
    font-size: var(--text-sm-size);
    font-weight: 600;
    color: #ffffff;
  }

  .auth__points small {
    display: block;
    margin-top: 2px;
    font-size: var(--text-caption-size);
    line-height: var(--text-caption-line);
    color: var(--bd-rail-muted);
  }

  .auth__foot {
    margin: 0;
    font-size: var(--text-caption-size);
    color: var(--bd-rail-muted);
  }

  .auth__panel {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--space-5) var(--space-4) var(--space-7);
  }

  .auth__card {
    width: min(420px, 100%);
  }

  .auth__tabs {
    display: inline-flex;
    gap: var(--space-1);
    padding: var(--space-1);
    border-radius: var(--radius-md);
    background: var(--color-surface-sunken);
    border: 1px solid var(--color-border);
  }

  .auth__tab {
    appearance: none;
    border: 0;
    min-height: 36px;
    padding: 0 var(--space-4);
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-text-muted);
    font: inherit;
    font-size: var(--text-sm-size);
    font-weight: 600;
    cursor: pointer;
    transition: background-color var(--motion-fast) var(--ease-out), color var(--motion-fast) var(--ease-out);
  }

  .auth__tab[aria-selected="true"] {
    background: var(--color-surface);
    color: var(--color-text);
    box-shadow: var(--shadow-sm);
  }

  .auth__title {
    margin: var(--space-5) 0 0;
    font-family: var(--font-display);
    font-size: var(--text-h4-size);
    line-height: var(--text-h4-line);
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--color-text);
  }

  .auth__sub {
    margin: var(--space-2) 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
    line-height: var(--text-sm-line);
  }

  .auth__form {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    margin-top: var(--space-5);
  }

  .auth__form :global(.bd-input) {
    min-height: var(--bd-touch);
  }

  .auth__error {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--color-error);
    border-radius: var(--radius-md);
    background: var(--color-error-bg);
    color: var(--color-error-text);
    font-size: var(--text-sm-size);
    line-height: var(--text-sm-line);
  }

  .auth__error :global(.bd-icon) {
    flex: none;
    margin-top: 2px;
  }

  .auth__submit {
    margin-top: var(--space-1);
    border-radius: var(--radius-md);
  }

  .auth__switch {
    margin: var(--space-4) 0 0;
    color: var(--color-text-muted);
    font-size: var(--text-sm-size);
    text-align: center;
  }

  .auth__link {
    appearance: none;
    border: 0;
    padding: 0;
    background: none;
    color: var(--color-accent-text);
    font: inherit;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }

  .auth__note {
    margin: var(--space-5) 0 0;
    padding-top: var(--space-4);
    border-top: 1px solid var(--color-border);
    color: var(--color-text-muted);
    font-size: var(--text-caption-size);
    line-height: var(--text-caption-line);
  }

  @media (min-width: 960px) {
    .auth {
      grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
    }
    .auth__brand {
      padding: var(--space-7) var(--space-6);
      gap: var(--space-6);
    }
    .auth__headline {
      font-size: var(--text-h2-size);
      line-height: var(--text-h2-line);
    }
    .auth__panel {
      padding: var(--space-7) var(--space-6);
    }
    .auth__title {
      font-size: var(--text-h3-size);
    }
  }
</style>
