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
    alias: { $domain: '../server/src/domain' },
    typescript: {
      // Type stubs for the shared server domain keep svelte-check strict without putting custom
      // `paths` in web/tsconfig.json (which would fight SvelteKit's generated tsconfig).
      config: (config) => {
        config.compilerOptions ??= {};
        config.compilerOptions.paths ??= {};
        config.compilerOptions.paths['$domain/*'] = ['../src/lib/domain-types/*'];
        return config;
      }
    }
  }
};

export default config;