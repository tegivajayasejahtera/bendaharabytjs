import { base } from '$app/paths';
import type { RequestHandler } from './$types';

export const prerender = true;

export const GET: RequestHandler = () => {
  const name = process.env.APP_NAME ?? 'Bendahara';
  const manifest = {
    id: base + '/',
    name,
    short_name: 'Bendahara',
    description: 'Catatan keuangan untuk ruang pribadi, pasangan, dan bisnis',
    lang: 'id-ID',
    dir: 'ltr',
    start_url: base + '/',
    scope: base + '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#fafafa',
    theme_color: '#fafafa',
    categories: ['finance'],
    icons: [
      { src: base + '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: base + '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: base + '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: base + '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }
    ],
    shortcuts: [
      { name: 'Catat transaksi', url: base + '/?tambah=1' },
      { name: 'Riwayat', url: base + '/riwayat' }
    ],
    share_target: {
      action: base + '/share',
      method: 'GET',
      params: { title: 'title', text: 'text', url: 'url' }
    }
  };
  return new Response(JSON.stringify(manifest, null, 2), { headers: { 'Content-Type': 'application/manifest+json' } });
};
