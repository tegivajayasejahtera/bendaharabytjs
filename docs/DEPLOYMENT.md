# Panduan Deploy, Upgrade, Backup, dan Restore

Dokumen ini untuk operator yang menjalankan Bendahara v3 di server sendiri. Aplikasi terdiri dari API Node 22 + SQLite (`server/`) dan aplikasi web statis hasil build SvelteKit (`web/build`).

## Prasyarat

- Node.js **22.5 atau lebih baru** (memakai modul bawaan `node:sqlite`).
- pnpm **12.23.0** (lihat `packageManager` di `package.json`).
- Reverse proxy TLS (Caddy, Nginx, atau sejenisnya) untuk akses jaringan/HTTPS.
- Tidak ada database eksternal, Redis, atau layanan pihak ketiga yang wajib.

## 1. Menjalankan langsung dengan systemd

```bash
# Salin atau clone repositori ini ke folder bendahara-v3, lalu:
cd bendahara-v3
pnpm install --frozen-lockfile
cp .env.example .env
# Sunting .env: minimal PORT, BASE_PATH, DATA_DIR, COOKIE_SECURE, TZ.
pnpm -C web build
pnpm -C server start
```

Server default mendengarkan di `127.0.0.1:8099` dengan base path `/bendahara-v3`. Untuk root domain, build ulang dengan `BASE_PATH="" pnpm -C web build` dan set `BASE_PATH=` di `.env`.

Contoh unit systemd (`/etc/systemd/system/bendahara-v3.service`):

```ini
[Unit]
Description=Bendahara v3
After=network-online.target

[Service]
Type=simple
User=bendahara
WorkingDirectory=/opt/bendahara-v3/server
EnvironmentFile=/opt/bendahara-v3/.env
ExecStart=/usr/bin/env node --disable-warning=ExperimentalWarning src/index.js
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=/opt/bendahara-v3/server/data
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now bendahara-v3.service
curl http://127.0.0.1:8099/healthz
```

Server membaca `.env` di root repositori saat startup (variabel environment yang sudah ada tetap diutamakan). `ReadWritePaths` harus mencakup `DATA_DIR` (default `server/data`) dan folder backup.

## 2. Docker / Compose

Repositori menyertakan `Dockerfile` multi-stage dan `docker-compose.yml`.

```bash
cp .env.example .env
# Opsional: sunting BASE_PATH, COOKIE_SECURE, TZ, LOG_LEVEL, AI_* di .env (Compose membaca env ini).
docker compose up -d --build
docker compose ps
curl http://127.0.0.1:8099/healthz
```

Catatan penting:

- Compose memetakan port ke `127.0.0.1:8099:8099` (hanya loopback). Pasang reverse proxy TLS di depannya.
- Di dalam container server mendengarkan `0.0.0.0` dengan `ALLOW_REMOTE_BIND=1`; jangan aktifkan mode ini untuk proses yang langsung terbuka ke internet tanpa proxy.
- Data tersimpan di volume bernama `bendahara-data` (mount `/data`). Container berjalan sebagai user `node`, root filesystem read-only, dan `/tmp` sebagai tmpfs.
- Setel `COOKIE_SECURE=1` bila URL publik memakai HTTPS (wajib untuk produksi).
- Untuk mengubah `BASE_PATH`, set di `.env` sebelum build; argumen build (`BASE_PATH`) dan runtime harus sama.
- Healthcheck memanggil `/healthz` di dalam container.
- **Env yang diteruskan Compose**: `HOST=0.0.0.0` dan `ALLOW_REMOTE_BIND=1` (wildcard bind di dalam container), `PORT=8099`, `DATA_DIR=/data`, `WEB_BUILD_DIR=/app/web/build`, `BASE_PATH`, `COOKIE_SECURE`, `TZ`, `LOG_LEVEL`, `RATES_ENABLED`, `RATES_PROVIDER`, `RATES_URL`, `RATES_BI_URL`, `RATES_BI_UA`, `APP_NAME`, `APP_VERSION`, `DB_PATH`, `RECEIPTS_DIR`, `BACKUP_DIR`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `AI_API_KEY`, `AI_BASE_URL`, dan `AI_VISION_MODEL`. Nilai diambil dari `.env` atau environment shell; nilai kosong memakai default aplikasi.
- **Web Push di Docker**: isi `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, dan `VAPID_SUBJECT` di `.env` lalu jalankan `docker compose up -d`. Tanpa kunci, push nonaktif dan pengingat in-app tetap berjalan.

## 3. Reverse proxy dan base path

Aplikasi harus menerima path prefix yang sama dengan `BASE_PATH` yang dipakai saat build web. Contoh Caddy yang mempertahankan prefix:

```caddy
example.com {
    handle /bendahara-v3/* {
        reverse_proxy 127.0.0.1:8099
    }
}
```

Jangan rewrite prefix kecuali kamu juga mengubah `BASE_PATH` dan membangun ulang web. Setelah pindah ke HTTPS, set `COOKIE_SECURE=1` lalu restart server. Server mencatat peringatan `prefix_mismatch` bila header `X-Forwarded-Prefix` berbeda dari `BASE_PATH`.

## 4. Variabel lingkungan

Semua variabel dibaca oleh `server/src/config.js`; `.env.example` memuat subset utama dengan komentar. Jangan pernah meng-commit `.env` atau folder `DATA_DIR`.

| Variabel | Default | Keterangan |
|---|---|---|
| `HOST` | `127.0.0.1` | Alamat bind; wajib loopback kecuali `ALLOW_REMOTE_BIND=1` dan `HOST` berupa `0.0.0.0`/`::` |
| `PORT` | `8099` | Port HTTP |
| `BASE_PATH` | `/bendahara-v3` | Prefix URL; `""` untuk root; harus sama dengan saat build web |
| `APP_NAME` | `Bendahara v3` | Nama aplikasi |
| `APP_VERSION` | `3.0.0+dev` | Versi yang dilaporkan `/api/me` dan halaman Pengaturan |
| `DATA_DIR` | `server/data` | Folder data |
| `DB_PATH` | `<DATA_DIR>/bendahara.db` | Path file SQLite |
| `RECEIPTS_DIR` | `<DATA_DIR>/receipts` | Folder file struk |
| `BACKUP_DIR` | `<DATA_DIR>/backups` | Folder backup otomatis (pre-migrate/pre-restore) |
| `WEB_BUILD_DIR` | `web/build` | Lokasi hasil build web |
| `COOKIE_SECURE` | `0` | Set `1` bila diakses lewat HTTPS |
| `TZ` | `Asia/Makassar` | Zona waktu default untuk tanggal, jadwal job, dan pengingat |
| `RATES_ENABLED` | `1` | `0` menonaktifkan pengambilan kurs otomatis |
| `RATES_PROVIDER` | `bi` | Sumber kurs default: `bi`, `er-api`, `frankfurter`, atau `manual` (bisa ditimpa admin instance lewat UI) |
| `RATES_URL` | `https://open.er-api.com/v6/latest/USD` | Endpoint er-api (dipakai provider er-api dan fallback mata uang lain saat provider bi) |
| `RATES_BI_URL` | `https://www.bi.go.id/biwebservice/wskursbi.asmx` | Basis webservice JISDOR Bank Indonesia |
| `RATES_BI_UA` | `Bendahara/3.0` | User-Agent ke bi.go.id |
| `LOG_LEVEL` | `info` | Tingkat log (`debug`, `info`, `warn`, `error`) |
| `ALLOW_REMOTE_BIND` | `0` | Hanya untuk container/reverse proxy; izinkan `HOST=0.0.0.0`/`::` |
| `AI_API_KEY` | kosong | Opsional; mengaktifkan scan struk AI (BYOK). Tanpa ini endpoint scan mengembalikan 503 |
| `AI_BASE_URL` | `https://api.openai.com/v1` | Endpoint kompatibel OpenAI untuk scan struk |
| `AI_VISION_MODEL` | `gpt-4o-mini` | Model visi untuk scan struk |
| `VAPID_PUBLIC_KEY` | kosong | Opsional; kunci publik Web Push |
| `VAPID_PRIVATE_KEY` | kosong | Opsional; kunci privat Web Push |
| `VAPID_SUBJECT` | `mailto:admin@example.invalid` | Kontak VAPID (`mailto:` atau `https:`) |

Web Push aktif hanya bila `VAPID_PUBLIC_KEY` dan `VAPID_PRIVATE_KEY` keduanya terisi. Bila hanya salah satu terisi, server mencatat `push_config_incomplete` dan push tetap nonaktif.

## 5. Akun, admin instance, dan pemulihan

- Pengguna pertama yang mendaftar menjadi **admin instance**. Hanya admin yang dapat mengunduh backup database (`/cadangan`) dan mengganti sumber kurs global.
- Registrasi bersifat terbuka (email + kata sandi, minimal 8 karakter). Jika instance dipakai di internet umum, batasi akses di reverse proxy atau pantau pendaftaran. Tidak ada saklar bawaan untuk menutup registrasi.
- Pengguna dapat mengubah kata sandi, melihat/mengeluarkan sesi, memasang PIN aplikasi, dan menghapus akun sendiri di **Preferensi** (`/preferensi`) dan **Keamanan akun** (`/keamanan`).
- Jika pengguna lupa kata sandi, minta akses ke server lalu jalankan dari root repo:

```bash
node server/src/cli.js reset-password <email-atau-username> <kata-sandi-baru>
node server/src/cli.js sessions revoke <email-atau-username>
```

Untuk Docker: `docker compose exec bendahara node --disable-warning=ExperimentalWarning src/cli.js reset-password <email-atau-username> <kata-sandi-baru>`. Kata sandi baru 8–200 karakter dan mencabut semua sesi pengguna.

Tidak ada reset lewat email/SMTP. Admin instance ditentukan dari pengguna paling awal terdaftar yang masih ada; jika akun admin pertama dihapus, pengguna terdaftar berikutnya yang tersisa menjadi admin instance.

Pembatasan percobaan (in-memory per proses, reset saat restart): registrasi 40 per alamat klien per 10 menit; login 10 kegagalan per 10 menit per klien+email; konfirmasi kata sandi 10 per pengguna per 10 menit; gabung undangan 10 per pengguna per 10 menit; unlock PIN organisasi 5 per pengguna+ruang per 15 menit; PIN aplikasi 5 kegagalan per sesi per 5 menit; pratinjau impor 20 per pengguna per 10 menit; scan struk 10 per pengguna per 10 menit; refresh harga pasar 10 per pengguna per 10 menit; refresh ticker live 30 per pengguna per 10 menit.

## 6. Backup

Backup berisi seluruh database SQLite (semua pengguna, hash kata sandi/PIN, sesi, ruang, transaksi, aset, modul v3, pengaturan, change log). File struk biner berada di `DATA_DIR/receipts` dan **tidak** ikut ke SQLite; simpan backup filesystem terpisah bila diperlukan. Backup tidak terenkripsi.

1. **Dari UI admin**: login sebagai admin instance → `/cadangan` → **Unduh backup database** (`GET /api/backup.db`). Endpoint menyajikan snapshot SQLite konsisten dan dibatasi 1 unduhan per menit.
2. **Dari CLI**:

```bash
node server/src/cli.js backup /path/backup/bendahara-$(date +%F).db
```

Untuk Docker:

```bash
docker compose exec bendahara node --disable-warning=ExperimentalWarning src/cli.js backup /data/backups/sebelum-upgrade.db
docker compose cp bendahara:/data/backups/sebelum-upgrade.db ./sebelum-upgrade.db
```

Simpan backup di luar server dan enkripsi bila perlu. Perlakukan seperti data sensitif.

## 7. Restore

**Hentikan server terlebih dahulu.** Restore menukar file database; jangan dijalankan saat server memakai database.

```bash
sudo systemctl stop bendahara-v3.service
node server/src/cli.js restore /path/backup/bendahara-2026-12-19.db
sudo systemctl start bendahara-v3.service
curl http://127.0.0.1:8099/healthz
```

Perilaku `restore`:

- memvalidasi file backup dengan `PRAGMA integrity_check` (file invalid/kosong tidak menyentuh database aktif);
- menyalin konsisten ke file sementara di folder database, memvalidasi salinan, lalu menggantinya secara atomik;
- memindahkan database lama beserta `-wal`/`-shm` ke `<BACKUP_DIR>/bendahara-before-restore-<timestamp>.db.bak`;
- berhasil juga bila database aktif belum ada.

Untuk Docker (salin backup ke volume `/data` dulu, lalu hentikan layanan):

```bash
docker compose cp ./bendahara-2026-12-19.db bendahara:/data/restore.db
docker compose stop bendahara
docker compose run --rm --entrypoint node bendahara --disable-warning=ExperimentalWarning src/cli.js restore /data/restore.db
docker compose start bendahara
```

Catatan: memulihkan backup lama juga memulihkan sesi dan kata sandi yang berlaku saat backup dibuat.

## 8. Upgrade

```bash
# 1. Backup dulu
node server/src/cli.js backup /path/backup/pre-upgrade.db
# 2. Ambil kode baru
git fetch --all --tags
git checkout <tag-atau-commit>
pnpm install --frozen-lockfile
# 3. Build ulang web dengan BASE_PATH yang sama
BASE_PATH=/bendahara-v3 pnpm -C web build
# 4. Restart
sudo systemctl restart bendahara-v3.service   # atau: docker compose up -d --build
curl http://127.0.0.1:8099/healthz
```

Migrasi SQL berjalan otomatis saat server membuka database. Sebelum migrasi baru (di atas versi 001) pada database yang sudah ada, server membuat backup `pre-migrate-<timestamp>.db` di `BACKUP_DIR` (default `DATA_DIR/backups`). Jangan mengubah file migrasi yang sudah dirilis; tambahkan migrasi baru.

Untuk Docker: `docker compose up -d --build` membangun ulang image dengan `BASE_PATH` dari `.env`; volume `/data` tetap. Jika `BASE_PATH` berubah, pastikan `.env` sudah diperbarui sebelum build.

## 9. Impor data Bendahara v2

Importer membaca database SQLite Bendahara v2 (satu ruang aktif) lalu membuat **ruang baru** di v3. Data lama di v3 tidak ditimpa. Jalankan dari root repo:

```bash
node server/src/import/v2-cli.js /path/ke/bendahara-v2.db <email-atau-username-owner-v3> \
  --mode couple --name "Rumah Tangga" --dry-run

# Setelah yakin:
node server/src/import/v2-cli.js /path/ke/bendahara-v2.db <email-atau-username-owner-v3> \
  --mode couple --name "Rumah Tangga"
```

- `--mode` mendukung `couple` (default), `personal`, dan `business`.
- Importer memetakan anggota, akun, kategori, transaksi, anggaran, tag, tujuan, pinjaman, transaksi berulang, tagihan kartu, metadata struk, pengaturan aman, dan kurs.
- File biner struk tidak ikut; hanya metadata struk yang diimpor dan file dilaporkan sebagai `skipped`.
- Akun pengguna v2 tidak disalin; pemilik dipetakan ke akun v3 yang sudah terdaftar.
- Setiap eksekusi membuat ruang baru; jangan jalankan dua kali untuk data yang sama.
- Uji dulu dengan `--dry-run`; backup database v3 sebelum impor. Detail: [MIGRATION_V2.md](MIGRATION_V2.md).

## 10. Pengingat dan Web Push (opsional)

Pengingat in-app selalu tersedia di `/pengingat`. Web Push butuh HTTPS, service worker, dan kunci VAPID:

```bash
node server/src/cli.js vapid-keys
```

Perintah mencetak `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, dan `VAPID_SUBJECT` (default `mailto:admin@example.invalid`). Salin ke `.env`, ganti `VAPID_SUBJECT` dengan kontak yang valid (`mailto:` atau `https:`), lalu restart server. Untuk Docker, tambahkan variabel itu ke environment Compose seperti di bagian 2.

Setelah aktif, pengguna menekan **Aktifkan notifikasi di perangkat ini** di `/pengingat`. Langganan berlaku untuk ruang yang sedang aktif saat diaktifkan; ulangi di ruang lain bila perlu. Di iPhone/iPad, pengguna harus memasang PWA ke Layar Utama terlebih dahulu (iOS 16.4+) dan membukanya lewat HTTPS. Job pengingat berjalan tiap 5 menit (pemindaian pertama 15 detik setelah start) dan mengirim pengingat yang jatuh tempo dalam 2 hari; pengiriman di-dedupe per pengguna+item. Endpoint yang sudah tidak aktif (404/410) dihapus otomatis. Langganan wajib berupa URL `https:` publik tanpa userinfo; literal `localhost`, `*.localhost`, `*.local`, dan alamat IP ditolak, dan pengiriman dibatasi 10 detik. Tanpa kunci VAPID, halaman pengingat tetap berfungsi dan menjelaskan bahwa push belum diatur. Rotasi kunci VAPID membatalkan semua langganan (pengguna perlu mengaktifkan ulang).

## 11. Scan struk AI (opsional, BYOK)

Setel `AI_API_KEY` (opsional `AI_BASE_URL`, `AI_VISION_MODEL`) di `.env` bila ingin fitur scan struk. Tanpa kunci, fitur mengembalikan 503 dan aplikasi tetap berjalan penuh. Gambar struk (JPEG/PNG/WebP, maks. 8 MB) dikirim server ke endpoint AI yang dikonfigurasi; beri tahu pengguna bila ini diaktifkan. Kunci hanya dibaca server dan tidak pernah dikirim ke klien.

## 12. Pemeliharaan dan job otomatis

- Kesehatan server: `GET /healthz` → `{ ok: true, db: "ok" }` (atau `503 { ok: false, db: "error" }`). Versi aplikasi terlihat di `/api/me` dan Pengaturan.
- Log: stdout/stderr service (systemd journal atau `docker compose logs -f`).
- Job berjalan in-process (satu proses; jangan jalankan dua instance terhadap database yang sama):
  - **Pemeliharaan harian 03:40** (zona waktu `TZ`): hapus permanen tombstone > 90 hari beserta file struknya, tombstone struk yatim, retensi aktivitas (90 hari / 1000 baris terbaru), padatkan `change_log`, hapus `applied_ops` > 120 hari, hapus catatan pengiriman push > 180 hari, hapus kurs lama untuk mata uang tak terpakai, `PRAGMA optimize` + checkpoint WAL.
  - **Kurs**: jika `RATES_ENABLED=1` dan provider otomatis, ambil pukul 06:05 dan (khusus provider `bi`) 12:15; saat startup bila belum ada kurs hari ini. Provider `manual` tidak mengambil otomatis.
  - **Pengingat push**: tiap 5 menit bila kunci VAPID aktif.
- CLI lain: `node server/src/cli.js maintenance`, `node server/src/cli.js rates` (ambil kurs sekarang; provider manual dilewati), `node server/src/cli.js vapid-keys`.

## 13. Pemecahan masalah

- **401/redirect setelah login**: periksa `BASE_PATH`, `COOKIE_SECURE`, dan apakah proxy meneruskan cookie/prefix. Di HTTPS tanpa `COOKIE_SECURE=1` atau di HTTP dengan `COOKIE_SECURE=1`, cookie tidak terkirim.
- **403 `forbidden` saat menyimpan di belakang reverse proxy**: server memeriksa `Origin` terhadap `Host`/`X-Forwarded-Host` dan menolak `Sec-Fetch-Site: cross-site`. Pastikan proxy meneruskan `Host` asli atau mengirim `X-Forwarded-Host` yang sama dengan host publik, serta tidak mengubah header `Origin`.
- **Halaman kosong/404 setelah upgrade**: build ulang web dengan `BASE_PATH` yang sama.
- **`HOST must be a loopback address`**: jangan set `HOST=0.0.0.0` kecuali di container/reverse proxy dengan `ALLOW_REMOTE_BIND=1`.
- **Lupa kata sandi admin**: gunakan CLI `reset-password` di server.
- **Data tidak muncul di perangkat kedua**: muat ulang setelah sinkron; pastikan ruang aktif benar.
- **Push tidak muncul**: pastikan HTTPS, kunci VAPID lengkap, izin notifikasi diberikan, langganan dibuat di ruang aktif, dan (untuk iOS) PWA dipasang ke Layar Utama.
- **Kurs tidak berubah**: cek sumber kurs di `/pengaturan`; provider `manual` memang tidak mengambil otomatis; pengambilan manual dibatasi 1 kali per 10 menit.
- Jangan mengekspos `DATA_DIR`, `.env`, atau file backup lewat web server statis.

## 14. Checklist keamanan produksi

- [ ] HTTPS aktif di reverse proxy; `COOKIE_SECURE=1`; port aplikasi tidak terbuka langsung ke internet.
- [ ] `DATA_DIR` dan file backup hanya dapat dibaca user service; backup disimpan terenkripsi di lokasi terpisah.
- [ ] `.env` tidak di-commit dan permission ketat (0600).
- [ ] Update rutin dependensi (`pnpm audit`, `pnpm outdated`) dan ikuti `SECURITY.md`.
- [ ] Review pendaftaran terbuka; batasi akses bila instance dipakai pribadi.
- [ ] Bila AI scan aktif, informasikan pengiriman struk ke penyedia AI dan setel kunci yang dibatasi.
- [ ] Bila Web Push aktif, setel `VAPID_SUBJECT` ke kontak yang valid.
- [ ] Baca [SECURITY-AUDIT.md](SECURITY-AUDIT.md) untuk perbaikan, risiko residual, dan advisory dependensi yang perlu dipantau.
