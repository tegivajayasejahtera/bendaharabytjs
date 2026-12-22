# Changelog

Semua perubahan penting dicatat di sini. Format mengikuti [Keep a Changelog](https://keepachangelog.com/id/1.1.0/) dan versi mengikuti [Semantic Versioning](https://semver.org/lang/id/).

## [Unreleased]

### Diubah

- Bahasa Indonesia pada label, petunjuk, dan pesan UI diperjelas. Pembaruan ini tidak mengubah data pengguna atau alur kerja.
- **Lisensi**: kode berganti dari MIT ke **MITNC-1.0 (MIT + No Claude)**. Semua pihak tetap mendapat hak MIT-style, kecuali Anthropic, PBC dan afiliasinya. MITNC-1.0 adalah lisensi source-available, bukan open source OSI. Commit dan salinan yang sudah dirilis di bawah MIT tetap tunduk pada MIT; versi setelah perubahan ini memakai MITNC-1.0. Teks lisensi mengikuti [the-shop/mitnc](https://github.com/the-shop/mitnc).

### Diperbaiki

- **Peringatan tsconfig**: pemetaan tipe `$domain/*` dipindah dari `web/tsconfig.json` ke hook `kit.typescript.config` di `web/svelte.config.js`. `web/tsconfig.json` kini hanya extends config SvelteKit; peringatan baseUrl/paths hilang dari sync, check, build, dan Docker.
- **Docker build**: tahap build web sekarang menyalin `server/src` sebelum `pnpm -C web build`, karena alias `$domain` web menunjuk ke `../server/src/domain`. Script `web build` menjalankan `svelte-kit sync` lebih dulu agar peringatan tsconfig hilang. CI menambah job `docker` yang membangun image dan smoke-test container.

## [3.0.0] - 2026-12-19

Rilis 3.0.0 pertama Bendahara v3: aplikasi keuangan self-hosted untuk Pribadi, Pasangan, dan Bisnis.

### Ditambahkan

- **Ruang & akun**: satu akun dengan ruang Pribadi otomatis, ruang Pasangan (maks. 2 anggota), dan ruang Bisnis. Undangan 6 digit (24 jam, sekali pakai), peran Owner/Manager/Admin/Pengamat, PIN organisasi, dan pengalihan ruang saat akun dihapus.
- **Autentikasi & keamanan akun**: daftar/masuk dengan email + kata sandi (scrypt), sesi cookie `bd_session` 30 hari, PIN aplikasi 4–6 digit dengan kunci otomatis, ganti kata sandi, daftar & cabut sesi, hapus akun dengan konfirmasi `DELETE`, dan halaman `/keamanan`.
- **CLI pemeliharaan**: `backup`, `restore` (validasi `PRAGMA integrity_check`, cadangan `.bak` database lama), `maintenance`, `rates`, `reset-password`, `sessions revoke`, dan `vapid-keys`.
- **Anggaran**: siklus anggaran dengan tanggal mulai 1–28 yang berlaku untuk periode anggaran; metode Kustom atau Seimbang 50/30/20 otomatis per kategori daun; override manual dipertahankan; opsi tampilkan sisa anggaran dan peringatan sebelum melewati batas.
- **Kekayaan**: aset tetap dengan penyusutan (garis lurus/salin menurun/nilai manual) dan porsi kepemilikan; investasi (saham, reksa dana, ETF, obligasi, kripto, emas, perak) dengan transaksi beli/jual/dividen, target alokasi, rencana DCA, dana darurat, pembaruan harga, dan ticker pasar. Kekayaan bersih dan skor kesehatan kini menggabungkan aset tetap dan investasi.
- **Pasangan**: jadwal bersama dengan PJ dan perkiraan biaya, jurnal keluarga (bersama/pribadi, kartu prompt), info penting, simulator dua opsi, konfirmasi transaksi besar (tandai dilihat/apresiasi), dan ringkasan keluarga dengan mode presentasi.
- **Bisnis**: persetujuan transaksi dengan ambang nominal (transaksi pending/ditolak tidak dihitung di saldo dan laporan), Prive Owner yang tercatat di ruang Bisnis dan Pribadi, profil usaha/logo, PIN organisasi, dan laporan laba-rugi per periode.
- **Pengingat & Web Push**: pusat pengingat untuk tagihan rutin, tagihan kartu, cicilan pinjaman, jadwal, rencana DCA, dan persetujuan tertunda; cache pengingat per ruang; langganan Web Push opsional via VAPID (kunci lewat CLI/env), notifikasi uji, dan pembersihan langganan kedaluwarsa.
- **Ekspor, cadangan & impor**: ekspor CSV/XLSX transaksi dengan filter periode; ekspor per modul (akun, kategori, anggaran, tag, anggota, aset, investasi, transaksi investasi, DCA, jadwal, jurnal, info, simulasi, pengaturan, kurs) dengan filter visibilitas; workbook `all.xlsx`; unduhan backup database `.db` untuk admin instance; impor CSV/XLSX dengan template dan pratinjau; importer Bendahara v2 lewat CLI ke ruang baru.
- **Catat cepat**: input suara (Web Speech API), share target PWA (`/share`) dengan parser teks transaksi, scan struk AI opsional (BYOK), unggah hingga 3 foto struk per transaksi (maks. 300 KB, JPEG/PNG/WebP).
- **Antarmuka dua bahasa**: Indonesia (default) dan English lewat helper `t('Indonesia', 'English')`; pilihan bahasa disimpan di ledger dan tersinkron.
- **PWA & offline-first**: service worker (precache shell, cache aset immutable dan gambar struk), IndexedDB per pengguna+ruang, antrean outbox dengan idempotensi `applied_ops`, tombstones 90 hari, penanganan konflik, dan halaman `/konflik`.
- **Lapisan offline modul v3**: cache GET per pengguna+ruang, outbox FIFO yang tahan muat ulang, ID sementara dengan pemetaan ke ID server, update optimis, retry dengan backoff, serta retry/buang operasi gagal lewat bilah offline. Cache dan antrean dibersihkan saat logout atau tidak ada sesi.
- **Gamifikasi**: streak, level, lencana, dan hari aktif di halaman Profil serta ditampilkan di Beranda.
- **Dokumentasi & tata kelola repo**: README, panduan pengguna ID/EN, panduan deploy, arsitektur, API, migrasi v2, SECURITY, CONTRIBUTING, CHANGELOG, TRADEMARK, NOTICE, LICENSE, kode etik, template issue/PR, CI (check, unit test server/web, build web), Dockerfile multi-stage, `docker-compose.yml`, dan `.env.example`.

### Diubah

- Versi paket dan aplikasi menjadi `3.0.0`.
- Skema database v3 ditambahkan lewat migrasi `005_v3` sampai `007_notifications`; migrasi berjalan otomatis saat startup dengan backup `pre-migrate-*.db` sebelumnya.
- Ekspor transaksi dan perhitungan laporan memakai transaksi berstatus `approved`; data pending tersedia di endpoint persetujuan/pull.
- Halaman `/preferensi`, `/pengaturan`, dan menu samping mengikuti mode ruang aktif (Pribadi, Pasangan, Bisnis).
- Laporan **Bulanan** dan **Statistik** (termasuk peta pengeluaran dan tren) mengikuti siklus anggaran; tampilan Harian/Kalender tetap memakai bulan kalender.

### Keamanan

- Kata sandi dan PIN di-hash dengan scrypt; token sesi disimpan sebagai hash SHA-256; cookie `HttpOnly`, `SameSite=Lax`, `Secure` opsional via `COOKIE_SECURE=1`.
- Pembatasan percobaan login (10 gagal/10 menit), registrasi (40 per alamat klien/10 menit), gabung undangan (10 per pengguna/10 menit), unlock PIN organisasi (5 per pengguna+ruang/15 menit), konfirmasi kata sandi (10 per pengguna/10 menit), dan PIN aplikasi (5 gagal/5 menit per sesi).
- Pemeriksaan asal permintaan (CSRF) untuk mutasi API berbasis cookie: menolak `Sec-Fetch-Site: cross-site` dan `Origin` yang tidak cocok dengan `Host`/`X-Forwarded-Host`; header keamanan `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `X-Permitted-Cross-Domain-Policies`, dan CSP pada dokumen HTML.
- Proteksi injeksi formula pada ekspor CSV (nilai teks berawalan `=`, `+`, `-`, `@`, TAB, atau CR diberi awalan kutip tunggal); file database, snapshot, dan folder data memakai mode 0600/0700 (best effort).
- Otorisasi per ruang dan peran diperiksa server, termasuk aturan Manager/Admin, persetujuan Owner, PIN organisasi per sesi beserta gate pada semua rute ber-ID ruang, dan visibilitas jurnal/info.
- Pengetatan dari audit keamanan: kode undangan memakai `crypto.randomInt`, batas percobaan gabung undangan/unlock PIN organisasi, `username` anggota lain tidak dikembalikan lewat entity/sync, validasi endpoint Web Push (HTTPS, tanpa host lokal/IP literal) dengan timeout pengiriman, batas unggahan/biaya (impor, scan, refresh pasar, ticker), serta mode file 0600/0700 untuk database, snapshot, dan folder struk.
- Ekspor dan respons API tidak menyertakan hash, token, PIN, atau kunci rahasia; email anggota lain tidak diekspor; unduhan backup database dibatasi untuk admin instance dan 1 kali per menit.
- Backup database tidak memuat file biner struk; restore hanya lewat CLI dengan validasi integritas saat server berhenti.

### Kualitas & pengujian

- Suite Playwright E2E (30 test; desktop + mobile Chromium/WebKit) mencakup auth/PIN/hapus akun, ruang & Couple, persetujuan/role bisnis, keuangan pribadi & anggaran otomatis, backup/ekspor/pengingat, offline-first (buat jadwal/jurnal saat offline lalu sinkron), dan alur mobile.
- Audit aksesibilitas axe-core WCAG 2.2 AA: 0 pelanggaran pada 37 scan (sebelumnya 3 aturan serious/44 node), plus uji keyboard skip-link, navigasi, dan fokus AddSheet.
- Audit Lighthouse/PWA dan emulasi mobile: registry fitur dipecah/lazy, AddSheet lazy-load, CSS font di-inline; `uses-text-compression` (API JSON) diatasi dengan negosiasi Brotli/gzip di `server/src/http/respond.js` (belum diukur ulang dengan Lighthouse). Dokumen: `docs/PERFORMANCE.md`, `docs/MOBILE-TESTING.md`, `docs/ACCESSIBILITY.md`, `docs/TESTING.md`.
- Seeder data demo sintetis (`node server/src/cli.js seed-demo <email> [--reset]`) dan 8 screenshot dokumentasi; CI menjalankan E2E + axe.
- Override dependensi produksi (`unzipper` 0.12.5, `uuid` 11.1.1, `glob` 14.0.6) agar `pnpm audit --prod` bersih (0 known vulnerabilities); XLSX tetap teruji.