# PSO-02 — Pengukuran terisolasi
PARTIAL. Jalankan node tools/storage/benchmark.mjs (Node 26.15.0). PSO_SAMPLE opsional untuk satu direktori lokal terdeidentifikasi tanpa symlink. Hanya baca, tanpa HTTP, DB atau cache. FormData diserialisasi lokal tanpa patientId. Nama akar sampel disamarkan. Ukuran multipart bergantung pada nama dan runtime.

| Tahap | Byte awal | Byte hasil | Selisih |
|---|---:|---:|---:|
| T0 → T1 sintetis |262144|131072|-131072|
| T1 → body lokal |131072|131498|426|

Empat berkas 64 KiB, dua kandidat, penghematan 50%. Satu sampel sehingga min, rerata, median, P90, P95 dan maks identik per tahap. Validasi jumlah byte dan overhead lulus. Tidak ada klaim latensi. T2 jaringan dan T3–T16, alokasi, RAM, CPU, WAL, kuota, puncak, biaya dan visual NOT TESTED. Hasil ini tidak mengukur integritas klinis. Lanjutkan audit pasangan sebelum perubahan retensi.
