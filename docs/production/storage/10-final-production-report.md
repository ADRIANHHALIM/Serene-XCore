# PSO-10 — Hasil dan keputusan produksi

**PARTIAL. Belum siap untuk produksi klinis.** Arsitektur tetap Axum, PostgreSQL, berkas lokal, Zstd lossless dan cache volume lokal. Perubahan mengurangi transfer yang pasti gagal, menghindari referensi ganda dalam satu seleksi, membatasi pembacaan ulang Zstd, memperbaiki hitungan eviksi serta melindungi kuota saat retry. Tidak ada migrasi, perubahan paket, kompresi lossy, penggantian sumber atau perubahan pengaturan VTK.

## Bukti sebelum dan sesudah

[Indeks fase dan rollback](README.md) · [CSV](benchmark.csv) · [Model biaya](capacity-model.md)

Bandingkan baseline 1fbae57 dengan runtime 9c0f7fc pada mesin Windows yang sama. Gunakan basis data baru per run dan berkas sintetis. Angka di bawah berasal dari pengujian berbeda dan tidak boleh dijumlahkan.

| Kasus | Awal | Akhir | Arti |
|---|---:|---:|---|
| Folder sintetis 262144 byte |131072|131072|Kandidat tetap 50%|
| Multipart Node lokal |131498|131498|Tanpa transmisi|
| Referensi ganda |16384|12288|Berkurang 4096 byte hanya pada kasus ini|
| Zstd level 3 untuk 1 MiB |524325|524325|Byte pulih identik|
| Eviksi file terkunci |100|0|Koreksi pelaporan byte bebas|
| Selisih penggunaan akun pertama setelah gagal |−20|0|Batch dibatalkan|
| PNG sintetis 256 × 256 |949|949|Sumber persisten identik|
| Body HTTP multipart PNG |1063|1063|Termasuk 114 byte overhead|
| Kuota sesudah unggah / hapus |949 / 0|949 / 0|Selisih 0 byte|

Amplifikasi sumber persisten PNG 1,00× terhadap input kanonis. Pengujian membaca ulang gambar, membandingkan respons setelah router dibuat ulang dalam proses yang sama dan memastikan direktori kosong setelah penghapusan. Tidak mengukur restart proses penuh. Uji pada satu PNG tidak mewakili CBCT. Amplifikasi fisik dan puncak N/A. CPU, RSS, WAL, blok fisik, capture, PDF, latensi, pembukaan serentak, hit rate, puncak staging dan biaya produksi aktual NOT TESTED.

## Reproduksi dan batas verifikasi

- Node 26.15.0, node --test "frontend/src/**/*.test.mjs" lulus 14/14. npm --prefix frontend run build lulus. node tools/storage/benchmark.mjs untuk T0–T1 dan serialisasi. node tools/storage/capacity.mjs menghasilkan 126 skenario.
- cargo test --workspace --lib lulus 30 tes reguler. cargo test -p xcore-imaging --test storage lulus 2/2. Untuk dua tes khusus, siapkan klaster PostgreSQL sekali pakai di loopback dengan pengguna pso yang dapat membuat DB dan PSO_TEST_PORT. Jalankan cargo test -p xcore-server --lib -- --ignored --nocapture. Tes lifecycle membuat DB unik dan menyisakannya di klaster uji. Jangan arahkan ke layanan bersama.
- Untuk perbandingan, ekspor Cargo.toml, Cargo.lock, crates, contracts dan migrations dari baseline ke folder sementara. Gunakan CARGO_TARGET_DIR terpisah untuk menghindari pemakaian ulang biner baseline. Tambahkan hanya modul storage_lifecycle_tests.rs dan deklarasi cfg(test) dari fase 10. Jalankan tes synthetic_image_lifecycle yang sama. Tidak perlu mengganti branch.
- cargo build --release -p xcore-server lulus. Kedua tes PostgreSQL lulus 2/2 setelah kompilasi ulang. Clippy lulus dengan peringatan pada kode di luar baris perubahan. Docker tidak tersedia. Pemeriksaan visual browser dan GPU NOT TESTED.

## WORKSTATION FROZEN — OWNER REVIEW REQUIRED

Pemilik memberi izin khusus PSO teruji. Perubahan area terlindungi meliputi validator unggahan, storage_io.rs, penghitungan eviksi di vti.rs, layanan penghapusan, kuota dan tes. Tidak ada bukti untuk menghapus VOL atau DICOM. VISUAL NOT TESTED. Belum ada validasi voksel, geometri, kalibrasi, MPR, VTK atau pengukuran klinis pasien. Target 40–50% dan 70% belum terbukti.

## Keputusan

Gunakan pilot terisolasi dan [skenario biaya](capacity-model.md). Sebelum produksi, ukur beban klinis terdeidentifikasi yang disetujui, uji kegagalan disk dan batas staging, konkurensi multiakun, rekonsiliasi pekerjaan historis, pemulihan lengkap dan kapasitas cache ketika semua studi aktif. Startup main.rs memanggil enforce_volume_cache_budget bila batas aktif. Hal ini tidak menjamin batas selama operasi. Cadangkan cache sampai rekonstruksi terbukti.

## Judul dan deskripsi PR untuk arsip

**Improve upload preflight, lossless storage, cache accounting and deletion retries**

Perubahan mempertahankan format dan otorisasi, menambahkan uji regresi Windows dan PostgreSQL, serta menyediakan pengukuran frontend dan model biaya. Risiko utama meliputi transaksi terbuka selama I/O penghapusan, kegagalan proses saat registrasi dan kurangnya bukti klinis 3D. Lihat daftar commit, cara membatalkan, uji dan batasan di atas. Pengiriman langsung ke main sesuai instruksi pemilik tanpa PR.
