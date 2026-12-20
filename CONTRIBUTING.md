# Berkontribusi ke Bendahara v3

Terima kasih sudah tertarik berkontribusi. Proyek ini adalah aplikasi keuangan self-hosted: **data pengguna tidak boleh keluar dari server yang mereka pilih**, dan setiap perubahan harus bisa diuji secara lokal.

## Sebelum mulai

- Baca [README.md](README.md), [SECURITY.md](SECURITY.md), [TRADEMARK.md](TRADEMARK.md), dan [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- Cari issue yang sudah ada; buka issue untuk perubahan besar sebelum menulis kode.
- Jangan pernah menempelkan data keuangan nyata, kunci API, token, hash, atau data pribadi di issue, PR, test, atau screenshot.

## Menyiapkan lingkungan

Prasyarat: Node.js **22.5+** dan pnpm **12.23.0** (lihat `packageManager` di `package.json`).

```bash
pnpm install --frozen-lockfile
cp .env.example .env
pnpm -C web build
pnpm -C server start      # http://127.0.0.1:8099/bendahara-v3/
```

Untuk pengembangan web: `pnpm -C web dev` (Vite di `127.0.0.1:5173`, proxy `/api` ke server `8099`).

## Pemeriksaan wajib

```bash
pnpm -C web check         # svelte-check
pnpm -C web test          # Vitest (unit, environment node + fake-indexeddb)
pnpm -C server test       # node:test (domain, sinkronisasi, ekspor, impor, restore, fitur v3)
pnpm -C web build         # BASE_PATH default /bendahara-v3
```

`pnpm test` menjalankan test server lalu test web. `pnpm check` menjalankan svelte-check.

Suite E2E browser dan aksesibilitas (Playwright + axe-core):

```bash
pnpm exec playwright install chromium webkit   # sekali; Linux: sudo pnpm exec playwright install-deps webkit
BASE_PATH=/bendahara-v3 pnpm -C web build
pnpm test:e2e          # 30 test: desktop + mobile Chromium/WebKit
pnpm test:e2e:a11y     # scan axe WCAG 2.2 AA + keyboard
```

E2E berjalan serial terhadap database sementara yang bersih; `tests/e2e/01-auth.spec.ts` harus dijalankan lebih dulu pada DB baru (lihat [docs/TESTING.md](docs/TESTING.md)).

### Apa yang dijalankan CI

`.github/workflows/ci.yml` berjalan di Node 22 + pnpm 12.23.0: `pnpm install --frozen-lockfile`, `pnpm -C web check`, `pnpm -C web test`, `pnpm -C server test`, `pnpm -C web build` dengan `BASE_PATH=/bendahara-v3`, instalasi browser Playwright (Chromium + WebKit), lalu `pnpm test:e2e`; laporan Playwright diunggah bila gagal.

### Test

- **Server** (`server/test/**/*.test.js`, `node:test`): domain (uang, kartu, pinjaman, validasi), ekspor CSV/XLSX, impor v2, akun/keamanan, ekspor modul v3, fitur v3 (pasangan, bisnis, aset/investasi, persetujuan), notifikasi/pengingat, restore database, dan hardening keamanan (`security.test.js`: header, throttle, CSRF, PIN, push, backup, ekspor, otorisasi).
- **Web** (`web/tests/unit/**/*.test.ts`, Vitest): format, keypad, repo IndexedDB, sinkronisasi push/pull, add sheet, anggaran & grup anggaran, kartu, grafik, kompresi gambar, mata uang, draft, audit, auto-budget 50/30/20, backup, ekspor modul, net worth, notifikasi, onboarding, pencarian, akun, palet, serta lapisan offline v3 (`features.offline.test.ts`: antrean, ID sementara, optimis, klasifikasi error/backoff).
- Tambahkan test untuk bug/fitur baru. Test tidak boleh memakai jaringan eksternal atau data pribadi. Test web memakai `fake-indexeddb`; jangan mengandalkan DOM penuh bila tidak perlu.

## Konvensi kode

### Server (`server/`)

- Node 22 ESM, `node:http`, `node:sqlite` (DatabaseSync), tanpa framework tambahan. Dependensi runtime hanya `exceljs` dan `web-push`.
- Validasi input di boundary HTTP; semua query data di-scope ke `ledger_id` dan anggota terautentikasi. Endpoint baru wajib memeriksa sesi, ruang aktif, peran (`requireWriter`, `requireOrg`, `isOwner`, aturan `sync/push.js`), dan kepemilikan data.
- Jangan pernah mengembalikan hash, token, PIN, atau kolom `*_hash` ke klien. Batasi field rahasia di response, ekspor, dan log.
- Semua perubahan data ruang dicatat di `change_log` agar klien bisa pull (untuk endpoint REST v3 gunakan `insertRow`/`updateRow`/`logChange` atau pola serupa; untuk data inti lewat `sync/push`).
- **Migrasi database**: tambahkan file SQL baru di `server/src/db/migrations/` dengan nomor berurutan (`008_*.sql` dst.). Jangan mengubah migrasi yang sudah dirilis. Migrasi berjalan otomatis saat startup dan membuat backup `pre-migrate-*.db` sebelum migrasi >001 pada database yang sudah ada.
- Rahasia hanya dari environment/config server (`server/src/config.js`). Jangan menaruh API key atau token di kode klien.
- Aturan bisnis murni sebaiknya di `server/src/domain/` agar bisa dipakai bersama klien (`$domain`) dan diuji.

### Web (`web/`)

- Svelte 5 runes, SvelteKit SPA (`adapter-static`), TypeScript, `pnpm -C web check` harus bersih.
- Gunakan komponen `bd-*` dan token di `web/src/lib/ui/tokens.css` serta `web/src/lib/ui/bendahara.css`. Jangan menambah aset, font, ikon, atau design system bermerek pihak lain. Ikon baru mengikuti registry Lucide yang ada.
- **Bahasa**: setiap teks UI baru memakai helper `t('Teks Indonesia', 'English text')` dari `web/src/lib/i18n/lang.svelte.ts`. Teks Indonesia argumen pertama, terjemahan Inggris argumen kedua. Pilihan bahasa ledger disimpan di setting `L:language`.
- **Data inti offline-first**: tulis lewat `repo` (`repo.save`, `repo.remove`, `repo.batch`) dan aksi di `web/src/lib/actions/`, bukan `fetch` langsung, agar IndexedDB + outbox + sinkronisasi tetap konsisten.
- **Modul fitur v3** (`v3-modes`, `v3-wealth`): gunakan `offlineGet`, `offlineMutate`, dan `onlineOnly` dari `$lib/features/v3-offline` (cache per pengguna+ruang, outbox FIFO, update optimis, ID sementara), bukan `api()` langsung. Tambahkan `refresh` path cache saat mutasi berhasil dan update optimis yang sesuai. Operasi yang secara alami butuh server (buat/join ruang, kode undangan, PIN organisasi, refresh harga, pratinjau impor) memakai `onlineOnly` dan pesan galat yang jelas. Pengingat, akun, cadangan, ekspor, dan notifikasi tetap memakai API langsung dengan status online.
- Jangan mengubah `X-Ledger-Id`/`X-Space-Id` atau header keamanan tanpa memperbarui test dan dokumen.
- Path dan tautan internal mengikuti `base` dari `$app/paths`; `BASE_PATH` harus sama saat build web dan saat server berjalan.

### Keamanan

- Ikuti pola scrypt/sesi di `server/src/v3/auth.js`: token acak, simpan hash, cookie `HttpOnly` + `SameSite=Lax` + `Secure` bila dikonfigurasi.
- Endpoint baru untuk ruang wajib memakai identitas ruang aktif (`c.ident`), bukan ID dari body tanpa pemeriksaan keanggotaan.
- Ekspor baru harus visibility-aware dan memfilter kunci rahasia (lihat `isSafeSettingKey` dan `buildModule`).
- Jangan menambah akses jaringan keluar tanpa mendokumentasikannya di `SECURITY.md` dan `docs/DEPLOYMENT.md`.

### Dokumentasi

Perbarui dokumen terkait bila perilaku berubah: `README.md`, `docs/API.md`, `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/USER_GUIDE_ID.md`, `docs/USER_GUIDE_EN.md`, `CHANGELOG.md`. Panduan pengguna ID dan EN harus tetap sinkron dengan label UI hasil `t(...)`.

## Commit dan Pull Request

- Commit kecil dengan pesan yang menjelaskan alasan perubahan.
- Sertakan di PR: ringkasan, cara menguji, screenshot untuk perubahan UI (tanpa data pribadi), serta risiko migrasi/keamanan.
- Gunakan template PR di `.github/PULL_REQUEST_TEMPLATE.md` dan isi checklist-nya.
- Jangan force-push ke cabang utama; jangan mencampur refactor besar dengan perbaikan bug.
- Dengan mengirim kontribusi, kamu setuju kontribusi dilisensikan di bawah **MITNC-1.0**. Hak merek/brand tidak ikut dipindahkan; lihat [LICENSE](LICENSE) dan [TRADEMARK.md](TRADEMARK.md).

## Melaporkan bug dan celah keamanan

- Bug biasa: buka issue dengan template bug (tanpa data pribadi).
- Celah keamanan: **jangan buka issue publik**; ikuti [SECURITY.md](SECURITY.md).

## Kontak

Gunakan GitHub Issues/Discussions repositori ini. Tidak ada alamat email pribadi yang dipublikasikan untuk dukungan.