# Panduan Pengguna Bendahara v3

Panduan ini menjelaskan cara memakai fitur Bendahara v3 sesuai label dan halaman yang benar-benar ada di aplikasi. Untuk operator server (deploy, backup, upgrade), lihat [DEPLOYMENT.md](DEPLOYMENT.md).

## 1. Masuk, daftar, dan instalasi

Buka alamat aplikasi di peramban. Di halaman masuk ada tab **Masuk** dan **Daftar**.

![Halaman masuk](screenshots/login.png)

- **Daftar**: isi **Nama**, **Email**, dan **Kata sandi** (minimal 8 karakter). Pengguna pertama yang mendaftar di server menjadi **admin instance** (boleh mengunduh backup database dan mengganti sumber kurs).
- **Masuk**: isi email dan kata sandi. Setelah berhasil, aplikasi memuat ruang aktif.
- Lupa kata sandi tidak bisa lewat email. Minta operator server menjalankan CLI `reset-password`; semua sesi lama akan dicabut.
- Belum ada akun? Pilih **Daftar di sini**. Sudah punya akun? Pilih **Masuk di sini**.

Aplikasi adalah PWA. Dari menu peramban pilih **Instal aplikasi** / **Tambahkan ke Layar Utama** agar bisa dibuka seperti aplikasi dan tetap berfungsi offline. Di iPhone/iPad, Web Push hanya bekerja setelah PWA dipasang ke Layar Utama (iOS 16.4+) dan dibuka lewat HTTPS.

## 2. Tampilan dan navigasi

Di ponsel ada bilah bawah: **Beranda**, **Dompet**, **Anggaran**, tombol **+** untuk mencatat transaksi, dan **Lainnya**. Di layar lebar muncul navigasi samping dengan menu lengkap. Menu tambahan muncul sesuai mode ruang aktif:

![Beranda](screenshots/dashboard.png)

- **Semua ruang**: Beranda, Dompet (`/akun`), Transaksi (`/riwayat`), Laporan (tab Statistik di Riwayat), Anggaran, Kalender, Aset (`/aset`), Rutin (`/tagihan`), Target (`/tujuan`), Hutang & Piutang (`/pinjaman`), serta Lainnya.
- **Menu Lainnya**: Anggaran, Tagihan rutin, Pinjaman, Tujuan tabungan, Kekayaan bersih, Kategori, Tag, Ekspor & cadangan, Aktivitas, Pengaturan. Plus **Konflik** bila ada konflik sinkronisasi.
- **Ruang Pasangan**: Jadwal (`/jadwal`), Jurnal (`/jurnal`), Info (`/info`), Simulasi (`/simulasi`), Keluarga (`/keluarga`), Konfirmasi (`/konfirmasi`).
- **Ruang Bisnis**: Persetujuan (`/persetujuan`), Tim (`/tim`), Prive (`/prive`), Laba-Rugi (`/laba-rugi`).
- **Akun & aplikasi**: Ruang & anggota (`/ruang`), Profil (`/profil`), Preferensi (`/preferensi`), Impor (`/impor`), Ekspor (`/ekspor`), Aktivitas (`/aktivitas`), Pengaturan (`/pengaturan`), Keamanan akun (`/keamanan`), Cadangan & admin (`/cadangan`), Pengingat (`/pengingat`).

Sudah masuk ingin keluar? Klik **Keluar** di bagian bawah navigasi samping. Keluar akan mengeluarkan sesi di server sekaligus mengosongkan cache dan antrean offline modul v3 di perangkat ini.

### Panduan sambutan

Setelah mendaftar pertama kali, aplikasi membuka **Mulai Bendahara** dengan langkah: Mode, Anggota, Akun & saldo awal, Kartu kredit, Hutang & piutang, Kategori, Anggaran bulanan, Tagihan & pemasukan rutin, Tujuan tabungan, dan Selesai. Langkah opsional bisa dilewati. Panduan bisa diulang dari **Pengaturan → Ulangi panduan**. Anggota yang baru bergabung ke ruang Pasangan bisa diminta meninjau data rumah tangga lewat menu Pengaturan.

## 3. Ruang: Pribadi, Pasangan, dan Bisnis

Buka **Ruang & anggota** (`/ruang`). Setiap akun otomatis punya satu ruang **Pribadi**. Di sini terlihat daftar **Ruang kamu** beserta mode, peran, dan jumlah anggota; tombol **Buka** mengganti ruang aktif tanpa keluar akun.

- **Buat ruang baru**: pilih mode **Pasangan** atau **Bisnis**, isi nama ruang, lalu tekan **Buat ruang pasangan** / **Buat ruang bisnis**.
- **Gabung dengan kode undangan**: masukkan kode 6 digit dari pasangan atau Owner ruang, lalu tekan **Gabung ke ruang**. Kode berlaku 24 jam dan sekali pakai; ruang Pasangan maksimal 2 anggota.
- **Pengaturan ruang** (khusus ruang aktif selain Pribadi): ubah **Nama ruang**, pasang **Logo ruang** (PNG/JPG/WebP kecil), isi **Profil usaha** (jenis usaha, telepon, situs web, alamat, deskripsi singkat), atau atur aturan.
  - Ruang Pasangan: **Aturan pasangan → Ambang konfirmasi transaksi besar**. Transaksi pasangan dengan nominal mulai nilai ini muncul di menu **Konfirmasi**. Isi 0 untuk mematikan.
  - Ruang Bisnis: **Aturan persetujuan → Perlu persetujuan Owner** dan **Ambang persetujuan** (transaksi anggota dengan nominal di atas ambang menunggu persetujuan; isi 0 agar semua transaksi anggota menunggu). Juga **PIN organisasi** 6 digit.
- **Anggota & undangan**: Owner ruang Bisnis dapat membuat peran Manager/Admin, mengeluarkan anggota, dan membuat **Kode undangan** untuk peran Manager atau Admin. Di ruang Pasangan, kode undangan dibuat untuk pasangan. Tombol **Salin kode** menyalin kode ke papan klip.
- **PIN organisasi** (Bisnis): setelah diatur, setiap sesi diminta PIN saat membuka ruang Bisnis. Owner dapat memasang, mengganti, atau menghapusnya di **Pengaturan ruang**. Salah PIN 5 kali dalam 15 menit akan dikunci sementara.
- **Ruang Pribadi**: hanya untukmu dan pengaturannya diubah lewat **Preferensi**. Dompet di ruang Pribadi juga menjadi sumber dompet untuk fitur **Prive** di ruang Bisnis.

## 4. Mencatat transaksi

Tekan **Catat** / tombol **+** di Beranda atau tombol **+** di bilah bawah. Lembar **Tambah transaksi** terbuka:

1. Pilih jenis di bagian atas: **Pengeluaran**, **Pemasukan**, atau **Transfer**.
2. Isi nominal dengan keypad, pilih **Dompet** (dan **Dompet tujuan** untuk Transfer), lalu pilih **Kategori**.
3. Buka bagian detail untuk mengubah tanggal, menulis **Catatan**, memilih **Tag**, atau mengisi kurs mata uang asing bila dompet memakai mata uang berbeda.
4. Tekan simpan. Transaksi tersimpan di perangkat dan disinkronkan otomatis; muncul notifikasi **Tersimpan** dengan tombol **Urungkan**.

Fitur tambahan di lembar catat: **Suara** (input suara lewat Web Speech API; teks masuk ke catatan, nominal diisi manual), **Scan struk** (opsional, butuh `AI_API_KEY` di server; foto struk dibaca AI untuk mengisi nominal, merchant, tanggal, kategori, dan catatan), serta lampiran foto struk di detail transaksi (maksimal 3 foto, JPEG/PNG/WebP).

Transaksi bisa diubah lewat **Ubah transaksi** dari daftar/detail. Transfer memindahkan saldo antar dompet dan tidak dihitung sebagai pengeluaran/pemasukan. Penyesuaian saldo tidak bisa diubah; hapus lalu buat penyesuaian baru.

**Catat dari Bagikan** (`/share`): tempel teks seperti "Makan siang 25rb" atau "Rp 25.000 kopi", tekan **Uraikan**, periksa nominal/tanggal/dompet/kategori, lalu simpan. Fitur ini juga menjadi target berbagi PWA.

## 5. Dompet dan saldo

Buka **Dompet** (`/akun`). Daftar dompet menampilkan saldo berjalan tiap akun: **Tunai**, **Bank**, **E-wallet**, dan **Kartu kredit**. Tombol **Tambah akun** membuka formulir:

- **Nama akun**, **Jenis**, **Mata uang**, **Saldo awal**, **Tanggal saldo awal**.
- Kartu kredit: **Tagihan berjalan saat ini**, **Limit kartu**, **Tanggal cetak tagihan**, **Jatuh tempo**, dan pengaturan pembayaran minimum. Beberapa kartu dapat memakai satu limit/bill bersama.

Di halaman detail akun tersedia **Sesuaikan saldo** (masukkan saldo sebenarnya; selisihnya dicatat sebagai transaksi penyesuaian), **Transfer**, daftar transaksi dengan saldo berjalan, dan **Lihat tagihan** untuk kartu kredit. Akun yang sudah punya transaksi bisa **diarsipkan** atau dihapus; akun arsip tetap dihitung di kekayaan bersih. Jenis dan mata uang terkunci setelah dipakai transaksi. Dompet dengan mata uang asing memakai kurs terbaru untuk nilai rupiahnya.

## 6. Riwayat, kalender, dan laporan

Menu **Transaksi** (`/riwayat`) menyediakan tampilan **Harian**, **Kalender**, **Bulanan**, dan **Statistik**, dengan pencarian **Cari transaksi** (catatan, kategori, dompet, tag). Tampilan Harian dan Kalender memakai bulan kalender dan penanda tanggal.

Tampilan **Bulanan** dan **Statistik** (dikenal sebagai **Laporan** di navigasi) mengikuti **siklus anggaran** di Preferensi. Jika siklus mulai tanggal 25, laporan memakai periode 25 sampai 24 bulan berikutnya. Tab Statistik menampilkan ringkasan pemasukan/pengeluaran, kategori, tren 12 periode, peta pengeluaran periode, dan perbandingan; data mulai bermakna setelah ada cukup transaksi (misalnya minimal 5 transaksi di periode berjalan).

Filter periode juga tersedia di beberapa halaman (Bulan ini, Bulan lalu, 30 hari, Kustom pada Laba-Rugi). Pengeluaran dan pemasukan pada laporan hanya menghitung transaksi berstatus **disetujui** (di ruang Bisnis, transaksi pending/ditolak tidak dihitung).

## 7. Anggaran

Buka **Anggaran** (`/anggaran`). Anggaran mengikuti **siklus anggaran** yang diatur di **Preferensi → Keuangan → Siklus anggaran** (tanggal mulai 1–28). Jika gajian tanggal 25, periode anggaran berjalan dari tanggal 25 sampai tanggal 24 bulan berikutnya.

![Anggaran](screenshots/budgets.png)

### Metode Kustom dan Seimbang 50/30/20

- **Kustom**: kamu mengatur batas per kategori secara manual lewat **Atur batas** / **Ubah batas**.
- **Seimbang 50/30/20**: pemasukan periode dibagi 50% **Kebutuhan**, 30% **Keinginan**, dan 20% **Tabungan & investasi**. Tekan **Terapkan 50/30/20** untuk mengaktifkan mode ini dan mengisi batas kategori pengeluaran (kategori daun/terdalam) berdasarkan kelompok anggaran tiap kategori. Pastikan kategori pengeluaran punya kelompok anggaran di halaman **Kategori**.
- **Otomatis**: setelah mode Seimbang aktif dan ada pemasukan di periode berjalan, batas kategori menyesuaikan otomatis. Perubahan manual yang kamu buat pada bulan berjalan dipertahankan; tekan **Terapkan ulang 50/30/20** untuk menimpa override bulan ini dengan hasil otomatis terbaru.
- Di **Preferensi → Keuangan** tersedia sakelar **Kelompok anggaran** (tampilkan pengelompokan), **Tampilkan sisa anggaran**, dan **Peringatkan sebelum melewati anggaran**.
- Klik kategori anggaran untuk melihat detail **6 bulan terakhir**: terpakai, batas, sisa, dan daftar transaksi.

## 8. Tagihan rutin, pinjaman, dan tujuan

- **Rutin / Tagihan rutin** (`/tagihan`): catat transaksi berulang (pengeluaran, pemasukan, transfer) dengan frekuensi, tanggal/jatuh tempo, pengingat, dan opsi lewati tanggal tertentu. Tagihan kartu kredit dan cicilan pinjaman juga muncul di sini beserta jatuh temponya. Halaman ini menampilkan ringkasan tagihan dan tombol bayar/catat.
- **Hutang & Piutang** (`/pinjaman`): pinjaman dengan akun sumber/tujuan, arah (hutang/piutang), pokok, bunga tahunan, metode pembayaran, tenor, tanggal mulai, dan jadwal cicilan. Detail pinjaman menampilkan sisa dan jadwal; cicilan dicatat sebagai transaksi.
- **Target** (`/tujuan`): tujuan tabungan dengan target nominal, tenggat, akun, dan progres kontribusi.

## 9. Aset & Investasi

Buka **Aset** (`/aset`). Ada tiga tab: **Aset Tetap**, **Investasi**, dan **Dana Darurat**.

![Aset & Investasi](screenshots/assets.png)

### Aset Tetap

Catat properti, kendaraan, perhiasan, atau barang bernilai lain dengan **Tambah aset**: nama, kategori, tanggal pembelian, harga perolehan, metode penyusutan (**none**/garis lurus/salin menurun), tarif atau umur manfaat, porsi kepemilikan (%), nilai kini opsional, akun kewajiban opsional, dan catatan. Aplikasi menghitung nilai kini dan porsi keluarga otomatis; daftar menampilkan harga perolehan, penyusutan, umur, nilai kini, dan porsi keluarga.

### Investasi

Tekan **Tambah investasi** untuk mencatat saham, reksa dana, ETF, obligasi, kripto, emas, atau perak: simbol, nama, jumlah, harga rata-rata, tanggal beli, sumber harga, target alokasi, akun, dan catatan.

- **Sumber harga**: `manual` (diisi sendiri), `yahoo` (saham/ETF; isi simbol ticker mis. `BBCA.JK`), `coingecko` (kripto; isi simbol dengan ID CoinGecko mis. `bitcoin`), atau `goldapi` (emas/perak; harga per gram rupiah).
- Tombol **Perbarui harga** mengambil harga terbaru untuk instrumen non-manual (butuh koneksi).
- Di detail investasi kamu bisa mencatat transaksi **Beli**, **Jual**, atau **Dividen**. Jual tidak boleh melebihi kepemilikan; dividen berupa nominal.
- Ringkasan menampilkan **Nilai pasar**, **Modal**, **Unrealisasi**, **Dividen bulan ini**, dan alokasi per jenis. Target alokasi diatur lewat tombol target (total maksimal 100%).
- **Rencana DCA**: rencana berkala mingguan/bulanan dengan nominal dan catatan. DCA hanyalah pengingat/rencana, bukan perdagangan otomatis; rencana muncul di Pengingat saat jatuh tempo.

### Dana Darurat

Menampilkan target dana darurat berdasarkan **Target bulan** (3/6/9/12 bulan, bisa diatur di sini atau di **Preferensi → Keuangan**), rata-rata pengeluaran 3 periode terakhir, dan dana siap pakai dari saldo positif dompet tunai, bank, dan e-wallet. Saldo negatif dan kartu kredit tidak dihitung.

Strip ticker pasar di bagian atas aplikasi menampilkan ringkasan kurs dan harga aset dari sumber publik; data di-cache 5 menit di server dan membutuhkan koneksi saat pertama dimuat.

## 10. Kekayaan bersih dan skor kesehatan

**Kekayaan bersih** (`/kekayaan`) menghitung kas & dompet, piutang, aset tetap, dan investasi dikurangi utang (kartu kredit dan pinjaman), termasuk akun arsip; mata uang asing memakai kurs terakhir. Grafik tren memakai perkiraan untuk bulan sebelumnya: aset tetap disusutkan per akhir bulan dan investasi memakai nilai pasar saat ini. Baris **Aset** pada halaman ini juga menampilkan ringkasan aset tetap dan investasi.

**Skor kesehatan keuangan** di Beranda dihitung dari arus kas, utang, dana darurat, anggaran, dan kekayaan. Bila data belum cukup, Beranda menampilkan catatan untuk mulai mencatat transaksi atau anggaran.

## 11. Fitur Ruang Pasangan

![Ringkasan keluarga](screenshots/couple.png)

- **Jadwal** (`/jadwal`): agenda bersama berisi judul, tanggal, jam mulai/selesai, anggota penanggung jawab (PJ), perkiraan biaya, dan catatan. Daftar dipisah menjadi **Akan datang** dan **Sudah lewat**.
- **Jurnal** (`/jurnal`): catatan bersama atau pribadi (**Bersama — terlihat pasangan** / **Hanya saya — pribadi**). Tersedia **Kartu obrolan** berisi pertanyaan reflektif dengan tombol **Ganti pertanyaan**, **Tulis jawaban**, dan **Tulis bebas**. Filter: Semua, Bersama, Hanya saya. Hanya penulis yang bisa mengubah/menghapus catatannya.
- **Info** (`/info`): simpan catatan penting, kontak, nomor pelanggan, dokumen, atau lainnya. Kategori: Catatan, Kontak, Nomor pelanggan, Dokumen, Lainnya; visibilitas bersama/pribadi. Ada pencarian **Cari judul, isi, atau kontak…** dan tombol salin kontak. Hanya pemilik yang bisa mengubah/menghapus.
- **Simulasi** (`/simulasi`): bandingkan dua opsi keuangan (mis. beli tunai vs kredit) dengan biaya awal dan per bulan; aplikasi menghitung total tiap opsi dan menandai mana yang **Lebih hemat**.
- **Konfirmasi** (`/konfirmasi`): transaksi besar pasangan di atas ambang muncul di sini. Tandai **Sudah kulihat** atau kirim **Apresiasi**. Atur ambangnya di **Ruang & anggota → Aturan pasangan**.
- **Keluarga** (`/keluarga`): ringkasan kekayaan bersih keluarga, rincian aset, arus kas periode berjalan, ringkasan bulanan 6 bulan terakhir, dan tombol **Mode presentasi** untuk menampilkan ringkasan layar penuh.

## 12. Fitur Ruang Bisnis

![Persetujuan transaksi](screenshots/business.png)

- **Tim** (`/tim`): lihat ringkasan ruang dan daftar **Anggota & peran**. Owner dapat mengubah peran **Manager** atau **Admin**, mengeluarkan anggota, dan membuat **Kode undangan** (6 digit, sekali pakai, 24 jam) untuk Manager/Admin. Peran **Pengamat** hanya-baca; Owner penuh.
  - **Manager**: mencatat transaksi dan mengelola dompet, kategori, tag, anggaran, tagihan rutin, tujuan, struk, serta laporan.
  - **Admin**: hanya mencatat transaksi baru (dan melihat data).
- **Persetujuan** (`/persetujuan`): Owner melihat transaksi **Menunggu persetujuan** dan **Ditolak**, lalu menekan **Setujui** atau **Tolak** dengan alasan (1–300 karakter). Transaksi milik Owner tidak perlu disetujui dan Owner tidak bisa menyetujui transaksinya sendiri. Anggota non-Owner bisa memantau transaksi mereka yang belum disetujui. Transaksi pending/ditolak tidak dihitung di saldo, laporan, ekspor, maupun pengingat.
- **Prive** (`/prive`, khusus Owner): catat uang Owner yang diambil dari usaha atau disetor ke usaha. Hubungkan dulu dompet pribadi (IDR, tunai/bank/e-wallet) lewat **Hubungkan dompet Prive**. Pilih dompet usaha, nominal, tanggal, dan catatan, lalu **Setor ke Prive** (mengurangi saldo usaha, menambah dompet pribadi) atau **Tarik dari Prive** (sebaliknya). Setiap transfer tercatat di ruang Bisnis dan ruang Pribadi.
- **Laba-Rugi** (`/laba-rugi`): pilih periode (Bulan ini, Bulan lalu, 30 hari, Kustom), lihat **Pemasukan**, **Pengeluaran**, **Laba bersih**/Rugi bersih, rincian per kategori, dan perbandingan arus kas. Hanya transaksi disetujui yang dihitung.

## 13. Pengingat dan notifikasi

Buka **Pengingat** (`/pengingat`). Halaman ini mengelompokkan **Tagihan**, **Jadwal**, **DCA**, dan **Persetujuan** yang perlu perhatian di ruang aktif: tagihan rutin, tagihan kartu, cicilan pinjaman, agenda, rencana DCA, dan transaksi menunggu persetujuan (khusus Owner Bisnis). Pengingat in-app mencakup 14 hari ke depan; tagihan terlambat ditampilkan hingga 60 hari ke belakang.

![Pengingat](screenshots/reminders.png)

Bagian **Notifikasi perangkat** mengatur Web Push:

- **Aktifkan notifikasi di perangkat ini** meminta izin peramban lalu mendaftarkan perangkat ke ruang aktif. Ulangi di setiap ruang/perangkat yang ingin menerima notifikasi.
- **Kirim notifikasi uji** mengirim notifikasi contoh (maksimal 1 kali per menit); **Matikan notifikasi di perangkat ini** menghapus langganan perangkat.
- Tombol **Muat ulang** memperbarui daftar pengingat. Saat offline, halaman menampilkan pengingat terakhir yang tersimpan di perangkat dengan label **Data tersimpan (offline)**.
- Jika server belum mengisi kunci VAPID, status menunjukkan **Push nonaktif di server** dan pengingat in-app tetap berfungsi.
- Di iPhone/iPad, pasang aplikasi ke Layar Utama dulu (iOS 16.4+) dan buka lewat HTTPS. Notifikasi di perangkat hanya berlaku untuk ruang yang sedang aktif saat diaktifkan.

## 14. Ekspor, cadangan, dan impor

### Ekspor data ruang (`/ekspor`)

Pilih **Periode** (**Bulan ini**, **Tahun ini**, **Semua**, atau **Rentang…** dengan tanggal **Dari**/**Sampai**), lalu:

- **Unduh transaksi** sebagai **Unduh CSV** atau **Unduh Excel** — berisi seluruh transaksi periode dengan akun, kategori, tag, dan jumlah struk.
- **Unduh semua modul (XLSX)** — satu workbook berisi semua modul ruang aktif: transaksi, akun, kategori, anggaran, tag, anggota, aset, investasi, transaksi investasi, DCA, jadwal, jurnal, info, simulasi, dan pengaturan (filter periode hanya berlaku untuk transaksi).
- **Ekspor per modul**: pilih **Modul data** (Transaksi, Akun, Kategori, Anggaran, Tag, Anggota, Aset, Investasi, Transaksi Investasi, DCA, Jadwal, Jurnal, Info, Simulasi, Pengaturan, Kurs), lalu **Unduh CSV modul** atau **Unduh Excel modul**.

Ekspor hanya memuat data ruang aktif sesuai izin visibilitas: jurnal/info privat hanya milikmu, email anggota lain tidak disertakan, dan kunci rahasia (hash/token/PIN/password) tidak pernah diekspor. Ekspor membutuhkan koneksi.

### Cadangan database (`/cadangan`)

Halaman **Cadangan & admin** hanya bisa dipakai **admin instance** (pengguna pertama yang mendaftar).

- **Unduh backup database** mengunduh snapshot SQLite seluruh instance (semua akun dan ruang) dengan nama `bendahara-<tanggal>.db`; dibatasi 1 unduhan per menit.
- Backup **tidak terenkripsi** dan berisi hash kata sandi/PIN serta sesi. Simpan di tempat aman; file biner struk tidak ikut.
- **Pulihkan dari backup (restore)** dijalankan operator dari terminal server, bukan dari browser: hentikan layanan, jalankan `node server/src/cli.js restore <backup.db>`, lalu nyalakan lagi. Database lama disimpan sebagai `.bak`.
- **Migrasi dari Bendahara v2** dijalankan lewat CLI di server: `node server/src/import/v2-cli.js <v2.db> <email> [--mode couple] [--dry-run]`. Setiap eksekusi membuat ruang baru; lihat [MIGRATION_V2.md](MIGRATION_V2.md).

### Impor transaksi (`/impor`)

1. Unduh **Template CSV** atau **Template Excel**. Kolom: `date`, `kind`, `amount`, `account`, `category`, `note`, `tags`.
2. Isi satu baris per transaksi: `date` format `YYYY-MM-DD`, `kind` berisi `expense` atau `income`, `amount` bilangan bulat rupiah tanpa titik/koma, `account`/`category` boleh kosong (memakai dompet dan kategori bawaan), `note` maksimal 500 karakter, `tags` dipisah `|` atau `;`.
3. Tekan **Pilih berkas** dan pilih `.csv`/`.xlsx` (maksimal 5 MB dan 1000 baris). Pratinjau menampilkan status **Siap**, **Tidak valid** (dengan alasan), atau **Terimpor**.
4. Tekan **Impor N transaksi** untuk menyimpan baris valid. Baris tidak valid dilewati; tag baru dibuat otomatis. Di ruang Bisnis yang memakai persetujuan, transaksi impor tetap mengikuti alur persetujuan. Setelah selesai kamu diarahkan ke **Riwayat**.

## 15. Preferensi, Pengaturan, Profil, dan Aktivitas

### Preferensi (`/preferensi`)

- **Tampilan**: **Tema** (**Ikuti sistem**, **Terang**, **Gelap**) dan **Bahasa antarmuka** (**Indonesia** / **English**). Pilihan bahasa tersimpan di ledger ruang aktif dan ikut tersinkron.
- **Keuangan**: **Siklus anggaran**, **Metode anggaran** (**Kustom** / **Seimbang 50/30/20**), **Kelompok anggaran**, **Tampilkan sisa anggaran**, **Peringatkan sebelum melewati anggaran**, **Target dana darurat**. Di ruang Bisnis hanya Owner yang dapat mengubah; Pengamat hanya-baca.
- **Keamanan aplikasi**: **PIN aplikasi** (pasang/ubah PIN 4–6 digit, pilih **Kunci otomatis setelah** 5/15/30/60/120 menit, atau hapus PIN). Mengubah/menghapus PIN meminta **Kata sandi akun**. Layar kunci muncul saat halaman dimuat ulang atau sesi terkunci.
- **Tautan**: Kelola ruang & anggota, Impor data, Ekspor data, Keamanan akun, Cadangan & admin, Profil & pencapaian.

### Pengaturan (`/pengaturan`)

- **Tampilan** (tema, getaran), **Mata uang** (mata uang dasar, sumber kurs otomatis, tombol **Perbarui kurs**, kurs manual untuk mata uang asing), **Anggota** (nama tampilan, warna, foto), **Data** (jumlah transaksi, **Data di perangkat ini**, **Status sinkron**, **Sinkronkan sekarang**, **Ekspor & cadangan**, **Ulangi panduan**), dan **Aplikasi** (**Versi**, tombol **Muat ulang aplikasi** bila versi baru tersedia).
- Sumber kurs otomatis: **Bank Indonesia (JISDOR)**, **ExchangeRate-API**, **Frankfurter (ECB)**, atau **Manual** (isi kurs sendiri, tanpa pengambilan otomatis). Mengubah sumber kurs hanya untuk admin instance; pengambilan manual dibatasi sekali per 10 menit.

### Profil (`/profil`), Aktivitas (`/aktivitas`), dan Kategori/Tag

- **Profil**: level, streak saat ini/terpanjang, jumlah transaksi, hari aktif, ruang aktif, status PIN, dan lencana yang didapat. Tersedia tautan cepat ke Preferensi & keamanan, Aset & investasi, Impor data, Ruang & anggota.
- **Aktivitas**: jejak aktivitas perubahan data di ruang aktif (ringkasan dan detail).
- **Kategori** (`/kategori`) dan **Tag** (`/tag`): kelola kategori pemasukan/pengeluaran (termasuk subkategori dan kelompok anggaran) serta tag.

## 16. Keamanan akun (`/keamanan`)

Buka **Keamanan akun** dari Preferensi atau menu Lainnya. Halaman ini membutuhkan koneksi.

- **Ubah kata sandi**: isi **Kata sandi saat ini**, **Kata sandi baru (min. 8 karakter)**, dan **Ulangi kata sandi baru**. Setelah disimpan, semua perangkat lain dikeluarkan; perangkat ini tetap masuk.
- **Sesi aktif**: daftar perangkat yang masuk beserta **Masuk**, **Terakhir dipakai**, dan **Berlaku sampai**. Perangkat ini ditandai **Perangkat ini**; perangkat lain bisa dikeluarkan satu per satu (**Keluarkan**) atau sekaligus (**Keluarkan semua perangkat lain**). Mengeluarkan perangkat lain tidak mengakhiri sesi di perangkat ini.
- **Hapus akun**: isi **Kata sandi akun** dan ketik `DELETE` (huruf besar), lalu tekan **Hapus akun permanen**. Akibatnya: data pribadi dan ruang Pribadi dihapus permanen; ruang bersama milikmu dialihkan ke anggota lain yang paling awal bergabung (atau ikut dihapus bila tidak ada anggota lain); di ruang milik orang lain riwayatmu tetap ada dengan nama tampilanmu; semua sesi dicabut. Ekspor data pentingmu dulu.

## 17. Bekerja offline dan sinkronisasi

![Status offline](screenshots/offline.png)

Aplikasi bisa dipakai tanpa koneksi untuk data yang sudah pernah dimuat di perangkat ini.

- **Buku besar inti** (dompet, transaksi, anggaran, tagihan rutin, tujuan, pinjaman, kartu, kategori, tag): perubahan disimpan di IndexedDB dan masuk antrean; indikator sinkron di bilah atas menampilkan status serta jumlah yang menunggu. Konflik dengan perubahan perangkat lain tersimpan di halaman **Konflik**; tarik ke bawah atau tekan **Sinkronkan sekarang** untuk memaksa sinkron.
- **Modul v3** (Ruang & pengaturan ruang, Jadwal, Jurnal, Info, Simulasi, Konfirmasi, Persetujuan, Prive, Aset, Investasi, transaksi investasi, target alokasi, DCA): data yang sudah dimuat di-cache per pengguna+ruang. Perubahan yang kamu lakukan saat offline langsung tampil (optimis) dan disimpan di antrean, lalu dikirim berurutan saat online. Bilah offline menampilkan salah satu status: **Offline**, **Antrean offline** (dengan jumlah tertunda), **Mengirim antrean…**, **Tersimpan di perangkat ini**, atau **Sesi berakhir**.
- Jika pengiriman gagal karena gangguan sementara, aplikasi mencoba lagi otomatis (jeda bertambah hingga 5 menit). Jika gagal karena kesalahan data (mis. validasi/izin), operasi ditandai gagal dan operasi setelahnya menunggu. Buka **Antrean gagal** lalu **Coba lagi** atau **Buang** per operasi. **Buang** menghapus perubahan itu dan tidak bisa dikembalikan.
- Jika sesi berakhir (401), antrean dihentikan sementara (**Sesi berakhir**); masuk lagi lalu tekan **Coba lagi**. Kamu juga bisa menekan **Coba lagi** di panel antrean untuk mencoba semua operasi yang gagal.
- Perpindahan ruang memakai cache dan antrean ruang masing-masing. Keluar (logout) atau berada di halaman masuk tanpa sesi menghapus seluruh cache dan antrean offline modul v3 di perangkat.
- **Operasi yang tetap butuh koneksi**: daftar/masuk, membuat atau bergabung ke ruang, membuat kode undangan, mengatur/menghapus/membuka PIN organisasi, memperbarui harga pasar, pratinjau impor, scan struk AI, ubah kata sandi/sesi/hapus akun, backup, ekspor, serta mengaktifkan/menguji notifikasi. Data yang belum pernah dimuat di ruang tersebut tidak tersedia offline (**Offline: data ini belum dimuat di perangkat**).
- Setelah logout, database IndexedDB buku besar inti, gambar struk, dan cache localStorage (total kekayaan, pengingat) masih tersimpan di perangkat sampai kamu menghapus data situs di peramban atau menghapus akun. Pada perangkat bersama, bersihkan data situs setelah keluar.

## 18. Privasi dan data

- Semua data keuangan tersimpan di server yang kamu pakai dan di perangkatmu. Tidak ada telemetri atau analytics.
- Permintaan keluar hanya terjadi saat fitur terkait dipakai: kurs (sumber kurs terpilih), harga pasar/ticker (Yahoo Finance, CoinGecko, gold-api.com, alternative.me), Web Push (layanan push peramban), dan scan struk AI (endpoint yang dikonfigurasi operator).
- File biner struk tidak ikut backup database; simpan folder `DATA_DIR/receipts` secara terpisah bila perlu.
- Detail keamanan dan pelaporan celah ada di [SECURITY.md](../SECURITY.md).

## 19. Pemecahan masalah

| Masalah | Solusi |
|---|---|
| Lupa kata sandi | Minta operator server menjalankan `node server/src/cli.js reset-password <email-atau-username> <kata-sandi-baru>`; lalu masuk dengan kata sandi baru. |
| PIN lupa atau layar terkunci | Gunakan PIN yang benar. Setelah 5 kali salah, tunggu 5 menit. Pemulihan PIN tidak lewat email; hubungi operator server bila tidak ingat. |
| Tidak bisa mengunggah/mengedit | Periksa peran ruang: **Pengamat** hanya-baca, **Admin** Bisnis hanya bisa membuat transaksi baru. |
| Perubahan offline belum terkirim | Pastikan online; buka bilah offline dan pilih **Coba lagi**. Jika **Sesi berakhir**, masuk lagi. |
| Data tidak muncul di perangkat lain | Tunggu sinkron atau tekan **Sinkronkan sekarang**; pastikan ruang aktif sama. |
| Notifikasi push tidak muncul | Pastikan HTTPS, izin notifikasi diberikan, server sudah mengatur kunci VAPID, dan di iPhone/iPad aplikasi dipasang ke Layar Utama. Uji dengan **Kirim notifikasi uji**. |
| Transaksi Bisnis tidak masuk saldo/laporan | Transaksi menunggu persetujuan Owner. Owner membuka **Persetujuan** untuk menyetujui/menolak. |
| Prive tidak bisa dihubungkan | Pastikan ada dompet pribadi IDR (tunai/bank/e-wallet) di ruang Pribadi dan kamu Owner ruang Bisnis. |
| Anggaran 50/30/20 tidak terisi | Pastikan metode **Seimbang 50/30/20** aktif, ada pemasukan di periode berjalan, dan kategori pengeluaran punya kelompok anggaran. |
| Impor menolak baris | Periksa format `date` (YYYY-MM-DD), `kind` (`expense`/`income`), `amount` bilangan bulat, dan nama dompet/kategori yang ada. |