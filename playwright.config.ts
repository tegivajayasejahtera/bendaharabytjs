import { defineConfig, devices } from '@playwright/test';

// Serial end-to-end suite. A throwaway server with a fresh temp DATA_DIR is started for every
// run by tests/e2e/server.mjs (see docs/TESTING.md). The app is served under /bendahara-v3.
const PORT = Number(process.env.E2E_PORT || 18110);
const APP_PATH = '/bendahara-v3';
const origin = `http://127.0.0.1:${PORT}`;
const baseURL = origin + APP_PATH;

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    baseURL,
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    reducedMotion: 'reduce',
    timezoneId: 'Asia/Makassar',
    locale: 'id-ID',
    acceptDownloads: true,
  },
  webServer: {
    command: 'node tests/e2e/server.mjs',
    url: origin + APP_PATH + '/healthz',
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { E2E_PORT: String(PORT) },
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'], browserName: 'chromium', viewport: { width: 1280, height: 900 } },
      grepInvert: /@mobile/,
    },
    {
      name: 'mobile-chromium',
      use: { ...devices['Pixel 7'], browserName: 'chromium' },
      grep: /@mobile/,
    },
    {
      name: 'mobile-webkit',
      use: { ...devices['iPhone 13'], browserName: 'webkit' },
      grep: /@mobile/,
    },
  ],
});
