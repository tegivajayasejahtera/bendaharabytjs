## Ringkasan

Jelaskan masalah dan solusi dalam 1–3 kalimat.

## Jenis perubahan

- [ ] Perbaikan bug
- [ ] Fitur baru
- [ ] Perubahan dokumentasi / terjemahan
- [ ] Migrasi database / keamanan (jelaskan di bawah)

## Cara menguji

1. ...
2. ...

## Checklist

- [ ] `pnpm -C web check` lulus
- [ ] `pnpm -C web test` lulus
- [ ] `pnpm -C server test` lulus
- [ ] `pnpm -C web build` lulus
- [ ] `pnpm test:e2e` lulus, atau dijelaskan bila perubahan tidak memerlukan E2E
- [ ] Tidak ada data pribadi, kunci API, token, atau screenshot berisi data nyata
- [ ] Teks UI baru memakai `t('Indonesia', 'English')`
- [ ] Perubahan offline-first/sync diuji tanpa koneksi bila relevan
- [ ] Migrasi database baru ditambahkan (jika perlu) dan tidak mengubah migrasi lama

## Catatan rilis

Risiko, migrasi, kompatibilitas, dan dampak keamanan.
