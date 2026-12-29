# PSO-04 — Batas unggahan
PARTIAL. uploadValidation.mjs memperhitungkan minimal 32 byte Content-Disposition per file, tanpa memperkirakan panjang nama atau boundary. Uploader.jsx memeriksa hasil sebelum xhr.send. Server tetap membatasi body dan memakai create_new per jalur. Filter, probe, photo_proc.txt, metadata, sumber dan kuota tidak berubah.

| Kasus sintetis | Sebelum | Sesudah |
|---|---|---|
| 536870912 byte isi | diterima frontend | ditolak sebelum transfer |
| Dua file 536870873 byte | lolos menurut kondisi lama | ditolak |
| 536869888 byte | lolos | lolos |

Tes regresi gagal sebelum perbaikan lalu 3/3 lulus. Build Vite lulus. Jaringan, konkurensi, pembatalan, staging, disk, kuota aktual dan visual NOT TESTED. Body aktual bisa lebih besar dari batas bawah. Lanjutkan uji kompresi.
