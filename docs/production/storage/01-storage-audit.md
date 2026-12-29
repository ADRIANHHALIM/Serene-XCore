# PSO-01 — Audit penyimpanan
Status PASS untuk pemetaan statis. Baseline main 1fbae57c76eba763f8991bf9d1040501231eec4e.
Tidak ada perubahan runtime. Tes uploadValidation 2/2. Statistik rata-rata dan maksimum tiap artefak, alokasi fisik, biaya dan puncak disk belum terukur.

## Alur
Seleksi → multipart → direktori studi → pemindaian → pemangkasan → Zstd → reservasi kuota → registrasi PostgreSQL
→ pratinjau / MPR / VTK → tangkapan dan laporan → pekerjaan penghapusan.

| Artefak dan pemicu | Modul dan lokasi | Retensi, kuota dan pemulihan |
|---|---|---|
| Ekspor dan kandidat | Uploader.jsx dan uploadValidation.mjs di perangkat pengguna | Filter ekstensi dan probe DICOM. Salinan vendor tetap pada pengguna |
| Staging multipart asli | server/studies.rs upload_study di direktori studi | Guard mencoba membersihkan kegagalan. Belum dibebankan |
| DICOM, VOL dan gambar terindeks | imaging/dicom.rs, morita.rs, storage_io.rs di direktori yang sama | Pertahankan dan cadangkan semua sumber hingga penghapusan sah. Kuota sesuai byte tersimpan. Dua representasi mungkin berbeda |
| Penggantian sementara | storage_io.rs .zsttmp satu direktori | Rename setelah flush. Tanpa backup. Risiko sisa bila proses mati |
| Volume turunan | imaging/vti.rs .xcore-cache RAW, meta.json, VTI zlib | Dapat dibuat ulang. Eviksi menurut mtime, studi aktif dikecualikan. Di luar reservasi sumber. Varian kualitas bisa berdampingan |
| Thumbnail dan preview | server/imaging.rs get_series_thumbnail dan get_volume_preview | Respons turunan. Persistensi lain dan duplikasi belum dipastikan |
| Capture | captures.rs WebP lossless berbasis konten dan derived_captures | Reservasi kuota, blob berpotensi bersama. Cadangkan blob dan referensi sampai penghapusan sah |
| PDF | analysis_reports.rs write_pdf per versi | Cadangkan versi dan relasi. Pembebanan kuota belum terverifikasi |
| Metadata, anotasi, kuota dan pekerjaan | migrations, PostgreSQL xcore_pgdata di docker-compose.yml | Cadangkan DB dan WAL konsisten dengan berkas. Retensi log, salinan luar host dan mount aplikasi belum terverifikasi |

## Prioritas
1. Tinggi. studies.rs mereservasi setelah menulis dan mengompresi. storage_quota.rs memakai UPDATE bersyarat, tanpa jaminan ruang staging. Audit kegagalan dan rekonsiliasi admin_storage.rs sebelum skala naik.
2. Tinggi. deletion.rs menyediakan retry dan scan_orphaned_storage. Pemulihan otomatis saat startup belum terbukti. Uji restore terisolasi.
3. Sedang. lib.rs membatasi body 536870912 byte sedangkan frontend menghitung isi saja. Ukur overhead sebelum mengubah seleksi.
4. Sedang. storage_io.rs membaca penuh sebelum mendeteksi magic Zstd. Level 3 mulai 16384 byte, hasil harus kurang dari 92% (hemat lebih dari 8%). Ukur alokasi.
5. config.rs menetapkan 8192 MiB global, nol menonaktifkan batas. migrations/001_standalone_core.sql menetapkan free 10 GiB. Pantau cache aktif terpisah.

WORKSTATION FROZEN — OWNER REVIEW REQUIRED

Izin pemilik terbatas pada PSO teruji. Tidak ada bukti ekuivalensi klinis. VISUAL NOT TESTED. Lanjutkan pengukuran terisolasi.
