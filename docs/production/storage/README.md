# PSO — Indeks bukti

Baseline main 1fbae57c76eba763f8991bf9d1040501231eec4e. Sesuai instruksi pemilik setiap perubahan langsung masuk main. SHA remote diperiksa setelah setiap push. Berkas patch lokal di luar Git tidak disertakan. Gunakan git show --stat dengan SHA untuk daftar berkas dan git diff --check untuk pemeriksaan spasi.

| PSO | Status | Commit | Pesan | Berkas dan baris |
|---|---|---|---|---|
|01|PASS|[a4edc16324d5f6901071de35de4d7674cc6bbc3f](https://github.com/ADRIANHHALIM/Serene-XCore/commit/a4edc16324d5f6901071de35de4d7674cc6bbc3f)|docs(storage): audit clinical storage lifecycle and establish baseline|1 +30|
|02|PARTIAL|[5ab040dbf93b9da1c2c6a5e3704ad0710787e53b](https://github.com/ADRIANHHALIM/Serene-XCore/commit/5ab040dbf93b9da1c2c6a5e3704ad0710787e53b)|test(storage): measure frontend selection and serialized multipart bytes|2 +53|
|03|PARTIAL|[0012936648f90c61f34feeed90618a8ec3ec3ebd](https://github.com/ADRIANHHALIM/Serene-XCore/commit/0012936648f90c61f34feeed90618a8ec3ec3ebd)|docs(imaging): record limits of volume equivalence evidence|1 +10|
|04|PARTIAL|[58dd571985b568b532f70d83ac929bb623e8e697](https://github.com/ADRIANHHALIM/Serene-XCore/commit/58dd571985b568b532f70d83ac929bb623e8e697)|perf(upload): reject selections that cannot fit multipart limits|3 +25 −2|
|05|PARTIAL|[a5ba4f88fc5f811edae33b09a78dedbf5ee71d6d](https://github.com/ADRIANHHALIM/Serene-XCore/commit/a5ba4f88fc5f811edae33b09a78dedbf5ee71d6d)|perf(storage): skip full file allocation for existing zstd sources|3 +53 −4|
|06|PARTIAL|[5e1990abc7caaa20b657a36b875a0a3e607b9248](https://github.com/ADRIANHHALIM/Serene-XCore/commit/5e1990abc7caaa20b657a36b875a0a3e607b9248)|perf(upload): avoid repeated file references within one selection|3 +20 −1|
|07|PARTIAL|[7277064781402a124ed3fe7c8a2ab80c9380cda0](https://github.com/ADRIANHHALIM/Serene-XCore/commit/7277064781402a124ed3fe7c8a2ab80c9380cda0)|fix(cache): count only successfully evicted volume files|3 +48 −8|
|08|PARTIAL|[14e1cb2ab32343b36e3ee928e085706ef1e644c0](https://github.com/ADRIANHHALIM/Serene-XCore/commit/14e1cb2ab32343b36e3ee928e085706ef1e644c0)|fix(storage): commit deletion quota releases atomically with job status|3 +99 −8|
|09|PARTIAL|[9c0f7fc782eb3d0c096836b407978e4bbc85ddc8](https://github.com/ADRIANHHALIM/Serene-XCore/commit/9c0f7fc782eb3d0c096836b407978e4bbc85ddc8)|fix(storage): stop deletion retries on malformed job records|2 +35 −4|
|10|PARTIAL|[Riwayat laporan akhir](https://github.com/ADRIANHHALIM/Serene-XCore/commits/main/docs/production/storage/10-final-production-report.md)|docs(production): publish storage benchmarks and infrastructure cost model|lihat commit|

Baca [laporan akhir](10-final-production-report.md), [model kapasitas](capacity-model.md) dan [data agregat](benchmark.csv). Setiap laporan bernomor memuat bukti spesifik fase. Semua metrik yang tidak dilaporkan berstatus NOT TESTED. Pembagian dengan penyebut tidak diketahui berstatus N/A.

## Rollback
Gunakan git revert pada commit terkait setelah memeriksa dependensi dan menjalankan tes ulang. Untuk pembatalan menyeluruh mulai dari 10 ke 01. Fase 01–03 hanya dokumentasi dan alat. Fase 04 dan 06 berbagi validator sehingga batalkan 06 dahulu. Fase 05 dan 07 berbagi file tes sehingga batalkan 07 dahulu. Fase 09 memperkuat 08 sehingga batalkan 09 dahulu jika keduanya dibatalkan. Hentikan retry penghapusan dan rekonsiliasi saldo sebelum membatalkan 08. Fase 10 berisi pengujian dan laporan. Tidak ada downgrade format atau migrasi. Revert kode tidak memulihkan data atau membalik transaksi yang sudah selesai.
