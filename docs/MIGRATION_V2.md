# Migrasi Data Bendahara v2

Importer v2 menyalin data dari database SQLite Bendahara v2 ke **ruang baru** di database Bendahara v3. Data v3 yang sudah ada tidak ditimpa. Setiap eksekusi membuat ruang baru, jadi jalankan sekali saja untuk data yang sama.

## Prasyarat

- Node.js 22.5+ dan repositori Bendahara v3 sudah terpasang serta pernah dijalankan (database v3 ada di `DATA_DIR`, default `server/data/bendahara.db`).
- Akun pemilik ruang baru sudah terdaftar di v3; importer mencari pengguna berdasarkan email atau username v3.
- Salinan file `.db` Bendahara v2 yang bisa dibaca. Importer hanya mendukung database v2 dengan **satu ruang (ledger) aktif**.
- Backup database v3 dulu: `node server/src/cli.js backup /path/backup/pre-v2-import.db`.

## Langkah

Jalankan dari root repositori. CLI membaca `.env` repo (dan environment proses).

```bash
# 1. Uji coba: validasi dan ringkasan saja, tidak menulis apa pun
node server/src/import/v2-cli.js /path/ke/bendahara-v2.db <email-atau-username-pemilik> \
  --mode couple --name "Rumah Tangga" --dry-run

# 2. Setelah ringkasan sesuai, jalankan tanpa --dry-run
node server/src/import/v2-cli.js /path/ke/bendahara-v2.db <email-atau-username-pemilik> \
  --mode couple --name "Rumah Tangga"
```

Opsi:

| Opsi | Default | Keterangan |
|---|---|---|
| `--mode couple\|personal\|business` | `couple` | Mode ruang baru di v3 |
| `--name "Nama Ruang"` | Nama ledger v2 | Nama ruang baru (maks. 60 karakter) |
| `--dry-run` | nonaktif | Validasi dan tampilkan ringkasan tanpa menulis ke database |
| `-h`, `--help` | — | Tampilkan bantuan |

Ringkasan yang dicetak mencantumkan ruang baru, pemilik, sumber, jumlah baris yang diimpor per tabel, tabel yang dilewati beserta alasannya, dan peringatan.

## Yang diimpor

- Anggota (dipetakan ke akun v3; pemilik menjadi Owner), dompet/akun, kategori, tag, transaksi, anggaran, tujuan, pinjaman, transaksi berulang, tagihan kartu, pengaturan, dan kurs.
- Metadata struk (transaksi induk, MIME, ukuran, dimensi, hash) — tanpa file gambarnya.
- ID baru dibuat dan relasi antar-baris dipetakan ulang. Baris sumber yang sudah dihapus (`deleted_at`) tidak disalin.

## Yang tidak diimpor

- Akun pengguna v2 (`users`): pemilik dipetakan ke pengguna v3 yang sudah ada; pengguna v2 lain tidak dibuatkan akun.
- File biner struk: berada di luar database v2; importer hanya menyalin metadata. Ringkasan melaporkan `receipt_files` yang dilewati.
- Riwayat aktivitas/log v2, `change_log`, `applied_ops`, draft, dan metadata skema.
- Tabel v2 lain yang tidak dikenali akan dilaporkan sebagai dilewati.
- Kunci pengaturan yang mengandung `secret`, `pin`, `token`, `password`, atau berakhiran `_hash` tidak disalin.

## Catatan

- Mode `couple` tetap menerima ruang v2 dengan lebih dari 2 anggota dan menampilkan peringatan; batas 2 anggota berlaku untuk undangan/join baru, bukan data hasil impor.
- Di ruang Bisnis, transaksi hasil impor mengikuti status persetujuan; transaksi lama yang belum disetujui tidak dihitung di saldo/laporan.
- Peran anggota v2 dipetakan ke peran v3; Owner selalu pemilik ruang baru.
- Setelah impor, buka ruang baru dari halaman `/ruang`, lalu periksa dompet, anggaran, dan laporan.
- Jika perlu mencoba lagi, buat backup dulu dan sadari eksekusi ulang membuat ruang kedua (data ganda).
- Untuk Docker: salin file v2 ke volume `/data` atau mount, lalu jalankan perintah importer lewat `docker compose run --rm --entrypoint node bendahara --disable-warning=ExperimentalWarning src/import/v2-cli.js ...`.
