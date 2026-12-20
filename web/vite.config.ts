import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

const base = (process.env.BASE_PATH ?? '/bendahara-v3').replace(/\/$/, '');

export default defineConfig({
  plugins: [sveltekit()],
  server: {
    fs: { allow: ['..'] },
    proxy: {
      [base + '/api']: {
        target: 'http://127.0.0.1:' + (process.env.DEV_API_PORT ?? '8099'),
        changeOrigin: false
      }
    }
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
    setupFiles: ['tests/unit/setup.ts']
  }
});
