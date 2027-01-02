# Uji pembukaan citra RSGM di workstation

Dasar perbandingan adalah commit `2b0ccc7`. Semua pengukuran menggunakan data dari koleksi RSGM di Drive. Salinan, pemetaan nama, akun dan log mentah berada di luar repositori. Uji menggunakan penyimpanan dan basis data lokal terpisah. Tidak ada migrasi skema.

## Cakupan data

| Sumber | Sebelum | Sesudah | Pemeriksaan |
| --- | ---: | ---: | --- |
| JPEG | 25/25 | 25/25 | Dimensi dan SHA-256 piksel sama |
| PNG | 7/7 | 7/7 | Dimensi dan SHA-256 piksel sama |
| TIFF LZW berpalet | 0/11 | 11/11 | SHA-256 piksel abu-abu sama dengan Pillow untuk setiap file |
| Morita VOL tunggal | 5/5 | 5/5 | Tiga bidang irisan di browser |
| DICOM CT tanpa preamble | 1/1 | 1/1 | 101 berkas menjadi satu seri 405 × 405 × 101 |
| Campuran Morita + 2 JPEG + 2 TIFF | 3/5 seri | 5/5 seri | Empat radiografi yang sama juga diuji terpisah di atas |

Indeks mencakup 1.220 folder. Seluruh 34 panoramik dan 9 sefalometri terkonfirmasi diuji. Enam VOL mewakili enam kombinasi radius dan jarak voxel yang ditemukan pada 695 folder berisi 700 VOL. Indeks mencatat 336.930 berkas DICOM. Satu seri DICOM dan enam VOL belum membuktikan kompatibilitas setiap berkas, transfer syntax, atau kombinasi beberapa volume dalam satu folder.

Pada lintasan akhir, 50 dari 50 pembukaan menampilkan kanvas yang terisi tanpa respons HTTP gagal atau kesalahan halaman yang terpantau. Semua memakai dua permintaan galeri per pembukaan. Build frontend lulus bersama 31 pengujian Rust dan 26 pengujian JavaScript.

Berkas scout bernama capture atau scout, kalibrasi PixelGain dan aset penampil tetap tersaring. TIFF multipage ditolak saat unggah agar halaman lain tidak hilang diam-diam. TIFF berpalet diuji untuk indeks 8-bit pada TIFF klasik. Salah satu palet tidak linier. Decoder membaca indeks dari buffer sementara dan menerapkan ColorMap asli. File sumber tidak berubah. BMP, WebP dan mesh belum terverifikasi dengan sampel RSGM.

## Kinerja

| Pengukuran | Sebelum | Sesudah |
| --- | ---: | ---: |
| Baca header VOL asli, median | 104,18 ms | 0,06 ms |
| Baca header VOL Zstd, median | 321,90 ms | 127,76 ms |
| Memori puncak proses baca header asli | 437,1 MiB | 11,7 MiB |
| Memori puncak proses baca header Zstd | 723,9 MiB | 14,7 MiB |
| Sampai citra 2D terlihat, median 32 kasus | 1,219 dtk | 0,436 dtk |
| Sampai tiga irisan terlihat, median 6 kasus | 10,637 dtk | 9,540 dtk |
| Permintaan ke /gallery/ pada satu tautan langsung yang sama | 89 | 2 |
| Permintaan ke /gallery/ saat kembali, 9 detik | 699 | 57 |

Header diukur per file dalam proses Linux terpisah dengan satu pemanasan dan lima pengulangan. Tabel memakai median dari enam median dan nilai tertinggi VmHWM. Ukuran, jarak voxel dan offset data sama pada 12 pasangan pembacaan. Panjang file asli diambil dari metadata. Aliran Zstd tetap diperiksa hingga akhir tanpa menyimpan seluruh hasil dekompresi.

Uji browser memakai build produksi frontend dan server Rust profil dev. Tabel membandingkan lintasan awal dan versi akhir pada 38 studi yang sama dengan urutan identik. Pengukuran antara sebelum perbaikan thumbnail dan tombol kembali memberi median 0,628 detik untuk 2D dan 8,114 detik untuk 3D. Waktu dihitung sejak navigasi langsung sampai rentang intensitas sampel kanvas 64 × 64 melebihi 8 pada citra atau ketiga bidang ortogonal, dengan interval pemeriksaan 180 ms. Ini menguji kemunculan gambar. Rendering permukaan 3D, ketepatan orientasi, dan semua irisan tidak terukur oleh kriteria tersebut. Kondisi cache dan beban mesin bisa berbeda. Gunakan waktu sebagai indikasi lokal. Pengukuran kembali ke galeri memakai daftar yang telah bertambah, termasuk entri lama tanpa file. Jumlah permintaan sebelum perbaikan terus bertambah pada detik 3, 6 dan 9 (211, 461, 699), sesudahnya tetap 57.

Pada studi campuran, thumbnail VOL tanpa cache sebelumnya menghasilkan HTTP 404 karena file volume diteruskan ke pembaca DICOM. Pratinjau sekarang berbagi proses konversi volume dengan workstation. Uji ulang dari JPEG menghasilkan PNG selebar 681 piksel. Saat membuka volume langsung, kelima thumbnail terisi. Konversi pertama tetap membutuhkan waktu dan ruang cache.

## Mengulang pengujian

Pakai direktori data lokal yang diizinkan, satu proses per pengukuran memori. Contoh pemeriksaan ini juga dapat disalin ke checkout dasar agar dua versi memakai prosedur identik. Jangan unggah hash piksel atau log kasus ke repositori.

```sh
cargo build --locked -p xcore-imaging --example check_source
for source in "$DATA"/*.vol "$DATA"/*.zvol; do
    test -f "$source" && target/debug/examples/check_source header "$source"
done
target/debug/examples/check_source picture "$DATA"/radio/*
target/debug/examples/check_source study "$DATA"/series "$DATA"/mixed
cargo test --workspace --locked
node --test $(find frontend/src crates/xcore-agent/src -name '*.test.mjs')
```

Untuk pengujian browser, unggah tiap studi ke lingkungan terisolasi, tunggu konversi, lalu buka tautan workstation langsung dalam satu tab. Pantau status HTTP, kanvas dan jumlah permintaan galeri. Periksa setiap tautan seri pada folder campuran, buka JPEG lebih dulu saat cache volume kosong, lalu uji tombol kembali. Jangan menghitung respons unggah saja sebagai keberhasilan render.

## Referensi

- [Format dan fitur image-rs](https://docs.rs/crate/image/latest) dan [implementasi image-rs](https://github.com/image-rs/image/blob/main/src/lib.rs)
- [Pembaca objek dicom-rs](https://github.com/Enet4/dicom-rs/blob/master/object/src/lib.rs) dan [format file DICOM Part 10](https://dicom.nema.org/dicom/2013/output/html/part10.html)
