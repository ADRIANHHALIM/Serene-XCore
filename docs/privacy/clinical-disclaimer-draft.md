# Penafian Klinis & Batasan Alat Bantu Serene X-Core (Draf)

- **Status Dokumen:** `DRAF BELUM DITERBITKAN — Menunggu konfirmasi operator & tinjauan regulasi kesehatan.`
- **Versi:** `v0.9-draft`
- **Tanggal Efektif:** `[PERLU KONFIRMASI OPERATOR: Tanggal berlaku resmi]`
- **Rute Publik Aplikasi:** `/clinical-disclaimer`

---

## 1. Sifat Layanan sebagai Alat Bantu Visualisasi

Serene X-Core adalah aplikasi web untuk mengelola dan meninjau radiografi kedokteran gigi 2D (panoramik, periapikal, bitewing, sefalometri) serta studi volume CBCT 3D (irisan MPR, render volume 3D, pengukuran, perencanaan implan virtual, tracing kanal saraf, tangkapan regio 2D, dan penyusunan laporan).

Serene X-Core **bukan pengganti** pemeriksaan fisik langsung, pertimbangan klinis independen, maupun keputusan diagnosis dan rencana perawatan dokter gigi atau dokter gigi spesialis radiologi kedokteran gigi.

---

## 2. Akurasi Pengukuran, Kalibrasi & Perencanaan Implan

1. **Ketergantungan Kalibrasi:** Ketepatan pengukuran milimeter pada 2D dan 3D bergantung sepenuhnya pada keakuratan metadata spasial DICOM (`PixelSpacing`, `SliceThickness`) dari mesin radiografi asal atau keakuratan kalibrasi objek referensi yang dilakukan pengguna.
2. **Tanggung Jawab Verifikasi:** Setiap penandaan kanal saraf (*inferior alveolar nerve*), batas sinus/anatomi, jarak pengaman, dan posisi/dimensi implan virtual **wajib diverifikasi ulang secara langsung oleh klinisi** sebelum tindakan bedah atau penatalaksanaan pasien.
3. **Kesesuaian Perangkat Layar:** Workstation analisis klinis dirancang untuk monitor desktop dengan resolusi memadai dan dibatasi agar tidak dibuka di layar ponsel untuk mencegah risiko kesalahan interpretasi klinis.

---

## 3. Integritas Citra Diagnostik & Non-Anonimisasi

- Berkas diagnostik yang diunggah disimpan dengan kompresi **lossless** (Zstd untuk berkas medis memenuhi syarat, WebP lossless untuk tangkapan 2D, dan penyematan citra lossless pada PDF) tanpa kompresi *lossy* pada citra diagnostik pasien.
- Serene X-Core tidak memodifikasi piksel citra diagnostik asli secara otomatis dan tidak melakukan anonimisasi DICOM otomatis.

---

## 4. Status Regulasi Alat Kesehatan (SaMD)

- **Klasifikasi / Izin Edar:** `[PERLU KONFIRMASI OPERATOR & KONSULTAN REGULASI: Nyatakan status resmi terhadap regulasi Kementerian Kesehatan RI / izin edar alat kesehatan perangkat lunak (SaMD), atau nyatakan secara tegas batasan penggunaan hanya untuk visualisasi pendukung/pendidikan internal sampai izin yang diperlukan diperoleh]`
- Tidak ada klaim sertifikasi medis atau persetujuan otoritas regulator yang diberikan berdasarkan pemeriksaan kode sumber semata.

---

## 5. Status Fitur Asisten AI (Copilot)

Pada kode build produksi saat ini, fitur asisten AI (Copilot) **dinonaktifkan secara permanen pada level kompilasi** (`import.meta.env.DEV && VITE_COPILOT_PROXY`) dan tidak tersedia bagi pengguna produksi. Apabila suatu saat fitur berbasis AI dipertimbangkan untuk produksi, evaluasi klinis, penilaian risiko privasi, dan pemberitahuan pengguna terpisah wajib dilakukan sebelum aktivasi.
