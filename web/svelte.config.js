import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

const base = (process.env.BASE_PATH ?? '/bendahara-v3').replace(/\/$/, '');

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter({ pages: 'build', assets: 'build', fallback: 'index.html', precompress: true, strict: false }),
    paths: { base, relative: false },
    serviceWorker: { register: false },
    version: { pollInterval: 0 },
    alias: { $domain: '../server/src/domain' }
  }
};

export default config;
