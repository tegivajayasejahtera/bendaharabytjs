# Kebijakan Keamanan

Bendahara v3 adalah aplikasi keuangan self-hosted. Kami menerima laporan celah keamanan dengan senang hati dan akan meninjaunya secara privat.

## Melaporkan celah

- Gunakan **GitHub Security Advisory** (privat) pada repositori ini. Jangan membuka issue publik untuk celah yang belum diperbaiki.
- Sertakan langkah reproduksi, versi atau commit, dampak, dan konfigurasi yang relevan (tanpa data pengguna lain).
- Jangan pernah melampirkan data keuangan nyata, kata sandi, token, kunci API, atau berkas backup.
- Kami berusaha membalas dalam 7 hari kerja dan akan memberi tahu saat perbaikan tersedia.

## Versi yang didukung

Rilis **3.x** menerima perbaikan keamanan. Perbaiki selalu ke versi terbaru di cabang utama.

## Audit keamanan

Audit keamanan internal tanggal 2026-12-19 beserta 11 perbaikan dan 11 test regresinya didokumentasikan di [docs/SECURITY-AUDIT.md](docs/SECURITY-AUDIT.md). Audit ini adalah review kode dan test, bukan uji penetrasi penuh. Ringkasan risiko residual (advisory dependensi, CSP dengan `unsafe-inline`, rate limit in-memory, dan lain-lain) ada di dokumen tersebut.

## Model autentikasi & sesi

- Masuk memakai email (atau username) dan kata sandi. Kata sandi dan PIN di-hash dengan **scrypt** (N=16384, r=8, p=1, garam acak 16 byte) dan dibandingkan constant-time.
- Registrasi terbuka untuk siapa pun yang bisa menjangkau server, dibatasi 40 percobaan per alamat klien per 10 menit (scrypt berbiaya CPU). Pengguna pertama yang terdaftar otomatis menjadi **admin instance** (berdasarkan `created_at` terawal); admin instance hanya bisa mengunduh backup database dan mengganti sumber kurs global.
- Sesi memakai token acak 32 byte di cookie `bd_session`; database hanya menyimpan hash SHA-256 token. Cookie bersifat `HttpOnly`, `SameSite=Lax`, `Path=BASE_PATH`, dan `Secure` bila `COOKIE_SECURE=1`. Masa berlaku sesi 30 hari.
- Login dibatasi 10 percobaan gagal per 10 menit untuk setiap kombinasi alamat klien + email (HTTP 429). Konfirmasi kata sandi pada ganti kata sandi, hapus akun, dan pasang/hapus PIN dibatasi 10 percobaan per pengguna per 10 menit.
- **PIN aplikasi** (4–6 digit) adalah lapisan kunci layar di atas sesi, bukan autentikasi kedua. Setelah tidak dipakai melewati `pin_timeout_minutes` (default 5, 1–1440), sesi terkunci (`423 pin_locked`) dan hanya `/api/me` serta endpoint `/api/auth/*` yang bisa diakses. Salah PIN 5 kali per sesi memicu jeda 5 menit. Mengubah atau menghapus PIN memerlukan kata sandi akun.
- Tidak ada verifikasi email, reset kata sandi lewat email/SMTP, 2FA, atau biometrik. Admin server mereset kata sandi dengan CLI `reset-password` dan mencabut sesi dengan `sessions revoke`.
- Mengganti kata sandi mencabut semua sesi lain; sesi saat ini tetap aktif. Menghapus sesi tertentu hanya bisa untuk sesi milik sendiri.
- Cookie sesi memakai `SameSite=Lax`, dan mutasi API (`POST`/`PUT`/`PATCH`/`DELETE`) menolak permintaan lintas situs: header `Sec-Fetch-Site: cross-site` ditolak, `Origin: null` ditolak, dan header `Origin` (bila ada) harus cocok dengan `Host` atau `X-Forwarded-Host` (`403 forbidden`). Klien non-peramban tanpa header tersebut tetap dilayani.

## Otorisasi per ruang dan peran

- Setiap request `/api/*` (kecuali `/healthz`, `/api/auth/login`, `/api/auth/register`) wajib memiliki sesi valid. Ruang aktif dipilih dari header `X-Ledger-Id` (atau `X-Space-Id`), dengan fallback ke ruang Pribadi; header ruang yang bukan milik pengguna ditolak `403 not_member`. Semua query data di-scope ke `ledger_id` ruang aktif.
- Endpoint ber-ID ruang (`/api/spaces/:id` dan sub-rutenya) memeriksa keanggotaan dan status kunci PIN organisasi untuk ruang di path, bukan hanya ruang aktif di header; hanya `POST /api/spaces/:id/unlock` yang dikecualikan.
- **Pribadi & Pasangan**: peran internal `owner` dan `member`. **Bisnis**: peran publik Owner, Manager, Admin, Pengamat dengan pemetaan internal `owner`, `admin`, `member`, `viewer`.
- **Pengamat** hanya-baca: semua operasi tulis ditolak `403 read_only`.
- **Admin** (Bisnis) hanya boleh membuat transaksi baru. **Manager** boleh membuat/mengubah dompet, kategori, tag, transaksi, tagihan rutin, tujuan, anggaran, dan struk, serta menghapus dompet/kategori/tag/anggaran/rutin/tujuan; menghapus transaksi hanya Owner.
- **Persetujuan transaksi**: di ruang Bisnis dengan `approval_required`, transaksi non-Owner berstatus `pending` bila `approval_threshold = 0` atau `base_amount > approval_threshold`. Transaksi pending/ditolak tidak dihitung di saldo, laporan, maupun ekspor. Hanya Owner yang bisa menyetujui/menolak, dan Owner tidak bisa menyetujui transaksinya sendiri (transaksi Owner langsung disetujui).
- **Prive** hanya untuk Owner ruang Bisnis: menghubungkan dompet pribadi (IDR, tunai/bank/e-wallet) dan mencatat setoran/penarikan yang tercatat di ruang Bisnis dan ruang Pribadi.
- **PIN organisasi** (6 digit, scrypt) hanya untuk ruang Bisnis. Selama terkunci, semua endpoint ruang Bisnis selain `/api/me`, endpoint `/api/auth/*`, dan `POST /api/spaces/:id/unlock` ditolak `423 org_pin_required`. Hanya Owner yang bisa memasang/menghapus PIN; pembukaan kunci berlaku per sesi selama `org_pin_timeout_minutes`. Percobaan unlock dibatasi 5 kali per pengguna+ruang per 15 menit.
- **Undangan** berupa kode 6 digit dari `crypto.randomInt`, sekali pakai, berlaku 24 jam; hanya Owner ruang Bisnis (atau anggota ruang Pasangan yang ruangnya belum penuh) yang bisa membuatnya. Kode disimpan di database dan ditampilkan ke Owner sampai dipakai/dicabut. Percobaan bergabung dibatasi 10 kali per pengguna per 10 menit.
- **Jurnal dan Info penting** memiliki visibilitas `shared` atau `private`. Entri privat hanya dikembalikan ke penulis/pemiliknya lewat API dan tidak ikut ekspor pengguna lain.
- **Peran & keanggotaan**: hanya Owner ruang Bisnis yang bisa mengubah peran (Manager/Admin), mengeluarkan anggota, dan membuat/mencabut undangan. Ruang Pasangan dibatasi maksimal 2 anggota. Ruang Pribadi tidak memakai undangan.

## Penghapusan data & akun

- `DELETE /api/auth/account` memerlukan kata sandi akun dan konfirmasi harfiah `DELETE`.
- Ruang Pribadi milik pengguna dihapus permanen beserta seluruh datanya. Ruang bersama yang dia miliki dialihkan ke anggota lain yang paling awal bergabung, atau dihapus bila tidak ada anggota lain. Di ruang bersama milik orang lain, baris anggota dilepas dan riwayat mempertahankan nama tampilan.
- Sesi, langganan push, hari aktivitas, lencana, dan baris pengguna dihapus. File struk di `DATA_DIR/receipts` dihapus best-effort; kegagalan penghapusan file tidak membatalkan penghapusan akun.
- Penghapusan baris data memakai tombstone (`deleted_at`). Job pemeliharaan malam menghapus permanen tombstone yang lebih tua dari 90 hari beserta file struknya, dan memadatkan `change_log`, `applied_ops`, serta jejak aktivitas. Artinya data yang dihapus (soft delete) masih ada di database sampai masa retensi itu lewat.
- Di sisi klien, setelah penghapusan akun berhasil, halaman `/keamanan` membersihkan database IndexedDB, cache struk, kunci localStorage milik akun tersebut, dan memicu penghapusan seluruh data lapisan offline v3 (`bendahara-v3-offline`). **Keluar (logout)** juga menghapus seluruh cache/outbox lapisan offline v3, tetapi database IndexedDB buku besar inti, cache gambar struk, dan cache localStorage per ruang (total kekayaan, pengingat) tetap tertinggal di perangkat sampai dibersihkan manual atau lewat penghapusan akun. Pada perangkat bersama, hapus data situs lewat peramban setelah keluar.

## Backup, restore, dan ekspor

- **Backup database** (`GET /api/backup.db`): hanya admin instance, dibatasi 1 unduhan per menit, berupa snapshot SQLite konsisten (`VACUUM INTO`). File sementara di `DATA_DIR/tmp` (mode 0700) dihapus setelah unduhan selesai; file database dan snapshot disetel mode 0600 (best effort). Isinya seluruh database: semua pengguna, hash kata sandi/PIN, sesi aktif, token hash, seluruh ruang, dan change log. **Tidak terenkripsi**. Simpan dan enkripsi sendiri di lokasi terpisah.
- **Restore** (`node server/src/cli.js restore <backup.db>`) harus dijalankan saat server berhenti. File divalidasi dengan `PRAGMA integrity_check`, disalin konsisten ke file sementara, database lama beserta `-wal`/`-shm` dipindahkan ke `<backupDir>/bendahara-before-restore-<timestamp>.db.bak`, lalu file baru di-rename atomik. Backup lama yang dipulihkan akan menghidupkan kembali sesi dan kata sandi yang berlaku saat backup dibuat.
- **Ekspor ruang** (`/api/export.*`) hanya berisi data ruang aktif dan mengikuti izin visibilitas anggota. Kunci settings yang mengandung `secret`, `pin`, `token`, `password`, atau berakhiran `_hash` tidak diekspor; kolom hash tidak pernah masuk baris API. Email anggota lain tidak diekspor (hanya email diri sendiri). Respons entity/sync untuk `members` hanya menyertakan `username` untuk baris pengguna yang sedang masuk; detail ruang menyertakan email hanya untuk baris Owner di ruang Bisnis (di ruang Pribadi/Pasangan semua anggota). Nilai teks CSV yang diawali `=`, `+`, `-`, `@`, TAB, atau CR diberi awalan kutip tunggal untuk mencegah injeksi formula spreadsheet.
- **Endpoint unggahan/biaya**: pratinjau impor dan scan struk hanya untuk penulis (bukan Pengamat) dan dibatasi per pengguna (20 dan 10 panggilan per 10 menit); refresh harga pasar 10 per 10 menit; refresh ticker live 30 per 10 menit (cache hit tidak dihitung). Batas ini in-memory per proses dan reset saat restart.
- **File biner struk** tidak ikut backup database maupun ekspor; simpan `DATA_DIR/receipts` secara terpisah bila perlu. Struk diunggah maksimal 300 KB, 3 per transaksi, format ditentukan dari magic bytes (JPEG/PNG/WebP), dan hanya bisa diakses anggota ruang yang terautentikasi.
- Migrasi database otomatis membuat backup `pre-migrate-*.db` di folder backup sebelum migrasi baru dijalankan.

## Data di perangkat & mode offline

- **Buku besar inti** (dompet, transaksi, anggaran, tagihan rutin, tujuan, pinjaman, kartu, pengaturan, aktivitas) disimpan di IndexedDB per pengguna+ruang. Operasi tulis masuk antrean outbox dan dikirim saat online; konflik dengan perubahan server disimpan terpisah dan ditampilkan di halaman `/konflik`.
- **Modul fitur v3** (Ruang, Jadwal, Jurnal, Info, Simulasi, Konfirmasi, Persetujuan, Prive, Aset, Investasi, DCA) memakai database IndexedDB terpisah `bendahara-v3-offline` berisi cache GET per pengguna+ruang dan outbox FIFO. Operasi tulis diantrikan secara durable sebelum update optimis; ID sementara (`tmp-...`) dipetakan ke ID server setelah berhasil. Hal ini berarti perubahan yang belum terkirim (termasuk data keuangan) tersimpan di perangkat dan tetap ada setelah muat ulang sampai berhasil dikirim, dibuang pengguna, atau dihapus saat logout.
- Cache tambahan di localStorage antara lain: total kekayaan (aset/investasi) per ruang, pengingat terakhir per ruang, preferensi tema/bahasa, dan data sesi terakhir. Service worker menyimpan shell aplikasi dan gambar struk di Cache Storage.
- Data lokal tidak terenkripsi. Siapa pun yang bisa mengakses profil peramban perangkat yang sama dapat membacanya. Gunakan kunci layar perangkat, dan bersihkan data situs setelah memakai perangkat bersama.
- Operasi yang tetap **hanya online** (gagal saat offline tanpa mengubah data lokal): daftar/masuk, membuat atau bergabung ke ruang, membuat kode undangan, mengatur/menghapus/membuka PIN organisasi, memperbarui harga pasar, pratinjau impor, scan struk AI, ganti kata sandi/sesi/hapus akun, backup, ekspor, serta mendaftarkan atau menguji Web Push. Pengingat menampilkan snapshot terakhir yang tersimpan; unggahan foto struk diantrikan oleh sinkronisasi inti.
- Aplikasi tidak mengirim telemetri atau analytics. Permintaan keluar hanya terjadi untuk: kurs (Bank Indonesia, er-api, Frankfurter sesuai sumber terpilih), harga pasar/ticker (Yahoo Finance, CoinGecko, gold-api.com, alternative.me), Web Push ke layanan push peramban, dan scan struk ke endpoint AI yang dikonfigurasi operator.

## Web Push, AI opsional, dan rahasia operator

- **Web Push** aktif hanya bila `VAPID_PUBLIC_KEY` dan `VAPID_PRIVATE_KEY` diisi. Langganan perangkat disimpan di server (endpoint + kunci `p256dh`/`auth`) dan payload berisi ringkasan pengingat (judul, nominal, tanggal). Pengiriman dilakukan lewat layanan push peramban (pihak ketiga) dengan batas waktu 10 detik. Endpoint langganan wajib `https:` tanpa userinfo dan menolak literal `localhost`, `*.localhost`, `*.local`, serta alamat IP literal; hostname yang resolve ke jaringan internal (DNS rebinding) tetap risiko residual yang perlu dibatasi di firewall. Endpoint uji hanya mengirim ke langganan milik pengguna di ruang aktif, dibatasi 1 kali per menit. Pengiriman memerlukan HTTPS; iOS/iPadOS 16.4+ memerlukan PWA terpasang di Layar Utama. Kunci privat VAPID hanya di server; rotasi kunci membatalkan langganan lama.
- **Scan struk AI** aktif hanya bila `AI_API_KEY` diisi di server. Gambar struk dikirim server ke endpoint kompatibel OpenAI (`AI_BASE_URL`, `AI_VISION_MODEL`). Kunci tidak pernah dikirim ke klien. Tanpa kunci, endpoint mengembalikan 503. Jika diaktifkan, operator harus memberi tahu pengguna bahwa foto struk diproses pihak ketiga.

## Praktik operator

- Jalankan server di balik reverse proxy HTTPS; set `COOKIE_SECURE=1`. Port aplikasi hanya loopback. `ALLOW_REMOTE_BIND=1` hanya untuk container/reverse-proxy dengan `HOST=0.0.0.0`/`::`.
- Lindungi `.env` (mode 0600, jangan di-commit) dan `DATA_DIR` (hanya user service). Folder berisi database, struk, dan backup tidak boleh disajikan sebagai file statis.
- Registrasi tidak punya saklar nonaktif; batasi pendaftaran di reverse proxy bila instance dipakai pribadi, dan pantau pengguna yang terdaftar (admin instance ditentukan dari pendaftar pertama).
- `.db`, `.env`, `server/data`, dan backup tidak boleh masuk repositori (lihat `.gitignore`).
- Jalankan `pnpm audit` dan perbarui dependensi secara rutin. Dependensi runtime server: `exceljs`, `web-push`; klien: `idb`, `browser-image-compression`, `canvas-confetti`. Font Inter/Bricolage Grotesque (OFL) dan ikon Lucide (ISC) didokumentasikan di `NOTICE.md`.

## Yang di luar cakupan

- Keamanan perangkat pengguna, peramban, atau reverse proxy operator.
- Kekuatan kata sandi pengguna (hanya minimal 8 karakter) dan kerahasiaan backup yang disimpan operator.
- Layanan pihak ketiga yang dipanggil fitur opsional (penyedia kurs, harga pasar, layanan push, penyedia AI).
