# Screenshot Dokumentasi

Screenshot tersedia di folder ini (tanggal ambil: 2026-12-19, build final `web/build` dengan `BASE_PATH=/bendahara-v3`). Semua gambar memakai data sintetis hasil `node server/src/cli.js seed-demo demo@example.invalid --mode all` (akun demo `demo@example.invalid`, ruang Pribadi, Demo Rumah Tangga, Demo Bisnis) — **tidak ada data pribadi, email asli, token, atau URL internal**. UI memakai bahasa Indonesia.

## Daftar berkas

| Berkas | Halaman | Ukuran | Keterangan |
|---|---|---|---|
| [`login.png`](login.png) | `/login` | 1440×1000 · 340 KiB | Halaman masuk/daftar (keadaan belum login, bahasa Indonesia) |
| [`dashboard.png`](dashboard.png) | `/` | 1440×1000 · 382 KiB | Beranda ruang Pribadi: saldo tercatat, kekayaan bersih, arus kas, anggaran, dompet |
| [`budgets.png`](budgets.png) | `/anggaran` | 1440×1000 · 196 KiB | Anggaran 50/30/20 dan daftar anggaran terpakai |
| [`assets.png`](assets.png) | `/aset` | 1440×1000 · 176 KiB | Tab Aset Tetap (3 aset) dengan tab Investasi dan Dana Darurat terlihat |
| [`couple.png`](couple.png) | `/keluarga` | 1440×1000 · 349 KiB | Ruang Demo Rumah Tangga: kekayaan bersih keluarga, arus kas pasangan, ringkasan bulanan |
| [`business.png`](business.png) | `/persetujuan` | 1440×1000 · 177 KiB | Ruang Demo Bisnis: persetujuan owner, 2 transaksi menunggu, 1 ditolak |
| [`reminders.png`](reminders.png) | `/pengingat` | 1440×2322 · 304 KiB | Halaman penuh: tagihan, pengingat mendatang, DCA, dan bagian “Notifikasi di perangkat ini” (push nonaktif di server) |
| [`offline.png`](offline.png) | `/jadwal` | 1440×1000 · 172 KiB | Ruang Demo Rumah Tangga dalam keadaan offline: OfflineBar “Offline — Tersimpan di perangkat ini”, banner offline, dan data jadwal dari cache/IndexedDB |

Semua screenshot diambil pada viewport desktop 1440×1000, `deviceScaleFactor: 1`, locale `id-ID`, zona waktu `Asia/Makassar`, tema terang. `reminders.png` sengaja `fullPage` agar bagian pengingat mendatang dan notifikasi perangkat terlihat. `offline.png` diambil setelah service worker mengontrol halaman, data dimuat online, lalu `context.setOffline(true)` dan halaman di-reload dari cache service worker + IndexedDB.

## Cara membuat ulang

Prasyarat: server lokal sekali pakai dengan data demo (jangan pakai data nyata; jangan menyentuh preview live di 8099):

```bash
# 1. Jalankan instance lokal dengan DATA_DIR sementara (contoh port 18120)
cd /home/ubuntu/Areas/bendahara-v3
mkdir -p /tmp/bendahara-shots/data
DATA_DIR=/tmp/bendahara-shots/data PORT=18120 HOST=127.0.0.1 BASE_PATH=/bendahara-v3 \
  COOKIE_SECURE=0 RATES_ENABLED=0 WEB_BUILD_DIR=$PWD/web/build \
  node server/src/index.js &

# 2. Daftarkan akun demo dan isi data contoh sintetis
curl -s -H 'Content-Type: application/json' \
  -d '{"email":"demo@example.invalid","name":"Demo Pengguna","password":"RahasiaDemo123!"}' \
  http://127.0.0.1:18120/bendahara-v3/api/auth/register
DATA_DIR=/tmp/bendahara-shots/data PORT=18120 BASE_PATH=/bendahara-v3 RATES_ENABLED=0 \
  node server/src/cli.js seed-demo demo@example.invalid --mode all

# 3. Ambil screenshot (butuh Chromium Playwright: pnpm exec playwright install chromium)
BASE_URL=http://127.0.0.1:18120/bendahara-v3 \
  DEMO_EMAIL=demo@example.invalid DEMO_PASSWORD='RahasiaDemo123!' \
  node scripts/screenshots.mjs
```

`scripts/screenshots.mjs` masuk dan keluar dari layar login lewat form asli, memilih ruang lewat `localStorage.bd.active_space`, mengambil 8 PNG di atas, dan memverifikasi OfflineBar muncul setelah offline. Opsi env: `SCREENSHOT_DIR`, `SCREENSHOT_DPR` (default 1), `PREVIEW=1` (menulis kandidat tambahan ke `/tmp/bendahara-shots-preview`). Skrip tidak ditambahkan ke `package.json`; tidak ada dependensi baru.

Catatan: `login.png` menampilkan halaman masuk; teks “Pratinjau privat” dan data pasar pada ticker mengikuti tampilan aplikasi saat build diambil. Angka pada screenshot adalah data demo sintetis, bukan data keuangan nyata.
