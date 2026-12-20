// E2E server launcher: fresh temp DATA_DIR per run, fixed loopback port, no optional network
// integrations, cleanup on exit. Started by Playwright's webServer (see playwright.config.ts).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const port = Number(process.env.E2E_PORT || 18110);
const buildDir = process.env.E2E_WEB_BUILD_DIR || path.join(repoRoot, 'web', 'build');
const stateFile = path.join(os.tmpdir(), 'bendahara-e2e-state-' + port + '.json');

if (!fs.existsSync(path.join(buildDir, 'index.html'))) {
  console.error('[e2e] web/build is missing. Run "pnpm -C web build" (or "pnpm test:e2e:build") first.');
  process.exit(1);
}

// Remove data left behind by a previously killed run on the same port.
try {
  if (fs.existsSync(stateFile)) {
    const old = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (old && typeof old.dataDir === 'string' && old.dataDir.startsWith(os.tmpdir() + path.sep)) {
      fs.rmSync(old.dataDir, { recursive: true, force: true });
    }
  }
} catch { /* stale state is best-effort */ }

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bendahara-e2e-'));
fs.writeFileSync(stateFile, JSON.stringify({ dataDir, port, pid: process.pid }));

let child = null;
let stopping = false;

function cleanup() {
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  try { fs.rmSync(stateFile, { force: true }); } catch { /* ignore */ }
}

function stop() {
  if (stopping) return;
  stopping = true;
  if (!child || child.exitCode !== null) {
    cleanup();
    process.exit(0);
  }
  child.kill('SIGTERM');
  const timer = setTimeout(() => {
    try { child.kill('SIGKILL'); } catch { /* ignore */ }
    cleanup();
    process.exit(0);
  }, 4000);
  child.once('exit', () => {
    clearTimeout(timer);
    cleanup();
    process.exit(0);
  });
}

for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, stop);
process.on('exit', () => { if (!child || child.exitCode !== null) cleanup(); });

child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(repoRoot, 'server', 'src', 'index.js')], {
  cwd: repoRoot,
  stdio: 'inherit',
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(port),
    BASE_PATH: '/bendahara-v3',
    DATA_DIR: dataDir,
    WEB_BUILD_DIR: buildDir,
    COOKIE_SECURE: '0',
    RATES_ENABLED: '0',
    LOG_LEVEL: process.env.E2E_LOG_LEVEL || 'warn',
    APP_NAME: 'Bendahara v3',
    APP_VERSION: '3.0.0-e2e',
    TZ: 'Asia/Makassar',
    // Optional integrations stay disabled so tests are deterministic and never hit third parties.
    VAPID_PUBLIC_KEY: '',
    VAPID_PRIVATE_KEY: '',
    AI_API_KEY: '',
    ALLOW_REMOTE_BIND: '',
  },
});

child.on('exit', (code, signal) => {
  if (stopping) return;
  cleanup();
  console.error('[e2e] server exited unexpectedly (code=' + code + ' signal=' + signal + ')');
  process.exit(code ?? 1);
});

console.log('[e2e] Bendahara v3 on http://127.0.0.1:' + port + '/bendahara-v3 (fresh DATA_DIR ' + dataDir + ')');
