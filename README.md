# Bendahara v3

Aplikasi keuangan self-hosted untuk pribadi, pasangan, dan usaha. Satu akun punya satu ruang Pribadi dan bisa membuat banyak ruang Pasangan serta Bisnis. Data tiap ruang terpisah, dan aplikasi tetap jalan saat offline berkat PWA + IndexedDB.

![Dasbor Bendahara v3](docs/screenshots/dashboard.png)

Dibangun dengan SvelteKit (SPA, Svelte 5), Node.js 22 (`node:http`, `node:sqlite`), dan IndexedDB. Tanpa database eksternal, tanpa Redis, tanpa telemetri, dan tanpa layanan pihak ketiga yang wajib.

## Fitur

- **Akun & ruang** — email/kata sandi, sesi cookie HttpOnly, PIN aplikasi, PIN organisasi untuk ruang Bisnis, undangan 6 digit, ganti ruang tanpa logout, ganti kata sandi, kelola sesi, dan hapus akun.
- **Pribadi** — siklus anggaran (tanggal mulai 1–28) untuk anggaran dan laporan Bulanan/Statistik, anggaran Kustom atau Seimbang 50/30/20 otomatis, aman dibelanjakan, skor kesehatan keuangan, anggaran per kategori, tagihan rutin, kartu kredit, tujuan tabungan, pinjaman, dan aset tetap.
- **Kekayaan** — aset tetap dengan penyusutan, portofolio investasi (saham, reksa dana, ETF, obligasi, kripto, emas, perak), transaksi beli/jual/dividen, target alokasi, rencana DCA, dana darurat, dan ticker pasar. Kekayaan bersih dan skor kesehatan ikut menghitung aset tetap serta investasi.
- **Pasangan (Couple)** — jadwal & penanggung jawab, jurnal keluarga, info penting, simulator keputusan, konfirmasi transaksi besar, dan ringkasan keluarga dengan mode presentasi.
- **Bisnis** — peran Owner, Manager, Admin, dan Pengamat; persetujuan transaksi dengan ambang nominal; Prive (hubungan dompet pribadi ↔ usaha); laba-rugi sederhana; profil usaha; PIN organisasi.
- **Pengingat & Web Push** — pusat pengingat in-app untuk tagihan, jadwal, DCA, dan persetujuan; notifikasi Web Push opsional via VAPID (iOS 16.4+ butuh Add to Home Screen).
- **Milikmu sepenuhnya** — ekspor CSV/XLSX per modul atau satu workbook lengkap, backup database SQLite (admin instance), restore dengan validasi integritas, impor CSV/XLSX dengan pratinjau, impor data Bendahara v2 lewat CLI.
- **Catat cepat** — keypad, input suara (Web Speech API), share target PWA, scan struk dengan AI visi opsional (BYOK), unggah foto struk (JPEG/PNG/WebP).
- **PWA & offline-first** — data inti (dompet, transaksi, anggaran, tagihan, tujuan, pinjaman, kartu) disimpan di IndexedDB per pengguna+ruang dan disinkronkan lewat antrean operasi; konflik ditampilkan di `/konflik`. Modul v3 (Jadwal, Jurnal, Info, Simulasi, Konfirmasi, Persetujuan, Prive, Aset, Investasi, DCA) memakai cache per ruang + antrean offline dengan ID sementara dan retry; bilah status offline menampilkan antrean dan perubahan yang gagal dikirim.
- **Bilingual** — antarmuka Bahasa Indonesia (default) dan English; pilihan bahasa tersimpan di ledger ruang aktif dan ikut tersinkron.

## Batasan saat ini

- Tidak ada reset kata sandi lewat email/SMTP, verifikasi email, atau 2FA/biometrik. PIN hanya kunci aplikasi. Reset kata sandi dilakukan admin server lewat CLI.
- Hanya PWA, belum ada aplikasi native. Belum ada impor rekening koran, impor Cashew, widget, atau tangkap notifikasi otomatis.
- Bukan akuntansi faktur/pajak. Rencana DCA hanya pengingat/rencana, bukan perdagangan otomatis.
- Satu proses server dengan SQLite (tidak untuk skala horizontal). File biner struk tidak ikut ke backup database.
- Verifikasi perangkat fisik iOS/Android belum dilakukan; checklist uji perangkat nyata ada di [docs/MOBILE-TESTING.md](docs/MOBILE-TESTING.md).
- Operasi yang tetap memerlukan koneksi: membuat/bergabung ke ruang, membuat kode undangan, mengatur/menghapus/membuka PIN organisasi, memperbarui harga pasar, pratinjau impor, scan struk AI, akun & keamanan, backup/ekspor, dan pendaftaran notifikasi. Lihat [panduan pengguna](docs/USER_GUIDE_ID.md) untuk mode offline tiap fitur.
- Fitur opsional yang memanggil jaringan: kurs, harga pasar/ticker, Web Push, dan scan struk AI. Tanpa diaktifkan, aplikasi tidak memanggil layanan tersebut.

## Mulai cepat

Prasyarat: Node.js **22.5+** (memakai `node:sqlite` bawaan) dan pnpm **12.23.0**.

```bash
pnpm install --frozen-lockfile
cp .env.example .env
pnpm -C web build
pnpm -C server start
```

Buka `http://127.0.0.1:8099/bendahara-v3/` (healthcheck: `/healthz`). Pengguna pertama yang mendaftar menjadi **admin instance**; hanya dia yang bisa mengunduh backup database dan mengganti sumber kurs global. Registrasi terbuka — batasi akses di reverse proxy bila perlu.

Jika memakai `BASE_PATH` lain (mis. root domain), build ulang web dengan nilai yang sama: `BASE_PATH="" pnpm -C web build`.

### Docker

```bash
cp .env.example .env
docker compose up -d --build
curl http://127.0.0.1:8099/healthz
```

Container mendengarkan `0.0.0.0` hanya di jaringan internal Compose, port dipublikasikan ke loopback (`127.0.0.1:8099`), data di volume `bendahara-data` (`/data`), filesystem read-only, dan berjalan sebagai user `node`. Pasang reverse proxy TLS di depannya dan set `COOKIE_SECURE=1`.

### Data demo lokal (opsional)

Untuk mencoba semua fitur dengan data sintetis, daftar akun lewat aplikasi lalu jalankan dari root repo:

```bash
node server/src/cli.js seed-demo email@kamu.test --mode all
```

Perintah ini membuat/mengisi ruang `Pribadi`, `Demo Rumah Tangga` (Couple), dan `Demo Bisnis` tanpa menyentuh ruang non-demo atau data pengguna lain. Muat ulang aplikasi lalu pilih ruangnya. `--reset` mengganti data demo; `--mode personal|couple|business` membatasi cakupan. Jangan menjalankan seeder demo di instance produksi yang berisi data nyata. Seeder tidak membuat user atau kata sandi.

### Pengembangan

```bash
pnpm -C server start      # API di 127.0.0.1:8099
pnpm -C web dev           # Vite di 127.0.0.1:5173, proxy /api ke 8099
pnpm -C web check         # svelte-check
pnpm -C web test          # unit test web (Vitest)
pnpm -C server test       # unit test server (node:test)
pnpm build                # build web

# E2E + aksesibilitas (butuh browser Playwright: pnpm exec playwright install chromium webkit)
BASE_PATH=/bendahara-v3 pnpm -C web build
pnpm test:e2e             # 30 test: desktop + mobile Chromium/WebKit, axe WCAG 2.2 AA
pnpm test:e2e:a11y        # hanya scan axe + keyboard
```

Variabel lingkungan didokumentasikan di [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) dan [.env.example](.env.example).

## Keamanan & data

- Kata sandi dan PIN di-hash dengan scrypt; token sesi disimpan sebagai hash; cookie `bd_session` bersifat HttpOnly, SameSite=Lax, dan `Secure` saat `COOKIE_SECURE=1`.
- Semua endpoint data memerlukan sesi dan keanggotaan ruang aktif. Peran Pengamat hanya-baca; aturan peran Bisnis dan persetujuan transaksi diperiksa di server.
- Tidak ada telemetri atau analytics. Permintaan keluar hanya untuk fitur yang kamu aktifkan/pakai: kurs, harga pasar, Web Push, dan scan struk AI.
- Backup `.db` berisi seluruh instance (termasuk hash kata sandi dan sesi) dan tidak terenkripsi — simpan di tempat aman.
- Laporkan celah keamanan lewat GitHub Security Advisory (privat), bukan issue publik. Lihat [SECURITY.md](SECURITY.md).

## Backup, impor, dan migrasi

- **Ekspor ruang**: `/ekspor` — CSV/XLSX transaksi, modul lain (akun, kategori, anggaran, aset, investasi, jurnal, dll.), atau satu workbook semua modul (`/api/export/all.xlsx`).
- **Backup database**: `/cadangan` (admin instance) atau `node server/src/cli.js backup <tujuan.db>`. Restore: hentikan server lalu `node server/src/cli.js restore <backup.db>`.
- **Impor transaksi**: `/impor` — unduh template CSV/Excel, unggah, lihat pratinjau, lalu impor baris valid.
- **Migrasi Bendahara v2**: CLI membuat ruang baru di akun yang sudah ada; lihat [docs/MIGRATION_V2.md](docs/MIGRATION_V2.md).
- **Lupa kata sandi**: `node server/src/cli.js reset-password <email-atau-username> <kata-sandi-baru>`; keluarkan semua sesi dengan `node server/src/cli.js sessions revoke <email-atau-username>`.
- File biner struk disimpan di `DATA_DIR/receipts` dan tidak ikut backup database.

## Pengingat & Web Push (opsional)

Pusat pengingat ada di `/pengingat`. Untuk Web Push, buat kunci VAPID dengan `node server/src/cli.js vapid-keys`, isi `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, dan `VAPID_SUBJECT` di `.env`, lalu restart. Push membutuhkan HTTPS dan service worker; di iPhone/iPad pengguna harus memasang PWA ke Layar Utama (iOS 16.4+) dulu. Tanpa kunci VAPID, pengingat in-app tetap berjalan.

## Bahasa

Antarmuka memakai Bahasa Indonesia sebagai default. Pilihan English ada di **Preferensi → Bahasa antarmuka** (di ruang Bisnis hanya Owner yang bisa mengubah; Pengamat hanya-baca) dan mencakup seluruh halaman aplikasi. Nama kategori/dompet, catatan, dan pesan error dari server dapat tetap berbahasa Indonesia.

## Dokumentasi

| Dokumen | Isi |
|---|---|
| [Panduan pengguna (ID)](docs/USER_GUIDE_ID.md) | Cara memakai tiap fitur, label UI, offline, keamanan akun |
| [User guide (EN)](docs/USER_GUIDE_EN.md) | The same guide in English |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Deploy, upgrade, backup/restore, impor v2, Web Push, variabel lingkungan |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Arsitektur server & klien, model data, sinkronisasi, keamanan |
| [docs/API.md](docs/API.md) | Referensi endpoint REST dan format error |
| [docs/MIGRATION_V2.md](docs/MIGRATION_V2.md) | Langkah migrasi data Bendahara v2 |
| [SECURITY.md](SECURITY.md) | Kebijakan keamanan dan pelaporan celah |
| [docs/SECURITY-AUDIT.md](docs/SECURITY-AUDIT.md) | Audit keamanan 2026-12-19, 11 perbaikan, risiko residual, dan advisory dependensi |
| [docs/PERFORMANCE.md](docs/PERFORMANCE.md) | Audit Lighthouse/PWA sebelum-sesudah, optimasi, dan rekomendasi tersisa |
| [docs/MOBILE-TESTING.md](docs/MOBILE-TESTING.md) | Hasil emulasi mobile + checklist uji perangkat fisik iOS/Android |
| [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md) | Audit axe-core WCAG 2.2 AA, temuan dan perbaikan |
| [docs/TESTING.md](docs/TESTING.md) | Cara menjalankan unit, server, E2E, axe, dan menambah test |
| [docs/screenshots/README.md](docs/screenshots/README.md) | Daftar 8 screenshot yang dirujuk dokumentasi (`login.png`, `dashboard.png`, `budgets.png`, `assets.png`, `couple.png`, `business.png`, `reminders.png`, `offline.png`) |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Lingkungan pengembangan, test, konvensi, PR |
| [CHANGELOG.md](CHANGELOG.md) | Riwayat rilis |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) | Kode etik kontributor |
| [TRADEMARK.md](TRADEMARK.md) | Kebijakan merek dan fork |
| [NOTICE.md](NOTICE.md) | Lisensi font dan ikon pihak ketiga |

## Lisensi dan merek

Kode Bendahara v3 dilisensikan di bawah **MITNC-1.0 (MIT + No Claude)** — lihat [LICENSE](LICENSE). Lisensi ini memberi hak MIT-style kepada semua pihak, **kecuali Anthropic, PBC dan afiliasinya**. MITNC-1.0 adalah lisensi **source-available**, bukan open source menurut definisi OSI. Teks lisensi mengikuti [MITNC-1.0](https://github.com/the-shop/mitnc).

Nama **Bendahara by TJS**, logo, dan design system TJS tidak ikut dilisensikan; fork wajib mengganti nama/logo dan tidak boleh memakai aset design system TJS. Baca [TRADEMARK.md](TRADEMARK.md) sebelum mempublikasikan turunan. Font Inter dan Bricolage Grotesque berlisensi OFL; ikon Lucide berlisensi ISC — lihat [NOTICE.md](NOTICE.md).