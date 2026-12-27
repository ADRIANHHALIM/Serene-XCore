# Kebijakan Privasi Serene X-Core (Draf)

- **Status Dokumen:** `DRAF BELUM DITERBITKAN — Jangan digunakan sebagai kebijakan final sebelum seluruh placeholder dikonfirmasi operator dan ditinjau konsultan hukum.`
- **Versi:** `v0.9-draft`
- **Tanggal Efektif:** `[PERLU KONFIRMASI OPERATOR: Tanggal berlaku resmi]`
- **Rute Publik Aplikasi:** `/privacy`
- **Basis Verifikasi Teknis:** Audit kode sumber `2026-12-27` (`security/privacy-data-governance`)

---

## 1. Identitas Penyelenggara & Kontak Privasi

- **Penyelenggara Layanan (Operator):** `[PERLU KONFIRMASI OPERATOR: Nama resmi badan hukum penyelenggara Serene X-Core]`
- **Alamat Domisili:** `[PERLU KONFIRMASI OPERATOR: Alamat resmi]`
- **Nomor Tanda Daftar PSE:** `[PERLU KONFIRMASI OPERATOR: Nomor pendaftaran PSE apabila berlaku]`
- **Kontak Pelindungan Data / DPO:** `[PERLU KONFIRMASI OPERATOR: Alamat email resmi permintaan privasi & hak subjek data]`

Untuk data akun pengguna (dokter gigi, mahasiswa, admin) dan formulir halaman publik, penyelenggara bertindak sebagai **Pengendali Data Pribadi**. Untuk data pasien, radiograf, anotasi, dan laporan klinis yang diunggah oleh dokter gigi, klinik, atau RSGM/FKG, pihak pengunggah/institusi bertindak sebagai **Pengendali Data Pribadi**, sementara penyelenggara memproses data tersebut sesuai instruksi melalui aplikasi dan Perjanjian Pemrosesan Data ([`dpa-draft.md`](./dpa-draft.md)).

---

## 2. Data yang Diproses oleh Serene X-Core

1. **Data Pendaftaran & Akun:** Nama lengkap, alamat email, peran (`dentist`, `student`, `platform_admin`, peran klinik), nomor STR dan NIDN opsional (dokter gigi), NIM dan email kampus (mahasiswa), profil opsional (gelar, spesialisasi, telepon, klinik), status tinjauan admin, waktu dan versi pengakuan kebijakan/ketentuan, serta pilihan opsional komunikasi pembaruan (`marketing_consent`, bawaan tidak aktif).
2. **Kredensial Autentikasi:** Kata sandi di-hash menggunakan algoritma **Argon2** dengan salt acak; kata sandi asli tidak pernah disimpan.
3. **Data Pasien & Pencitraan Klinis:** Profil pasien (`full_name`, `mrn`, `date_of_birth`, `gender`, `phone`, `email`, `notes`, `external_patient_ref`), berkas DICOM/Morita/radiograf 2D asli (termasuk header DICOM, *private tags*, dan teks identitas yang tercetak di piksel citra), serta berkas turunan (cache volume 3D/MPR, tangkapan regio 2D lossless WebP, render teranotasi, dan laporan PDF).
4. **Data Kolaborasi & Supervisi Akademik:** Anotasi, pengukuran, perencanaan implan, tracing kanal saraf, kasus analisis, daftar berbagi antar dokter beserta izin baca/edit/implan/laporan, serta pengajuan mahasiswa, catatan revisi, dan riwayat keputusan DPJP.
5. **Data Formulir Publik:**
   - Permintaan demo: nama lengkap, institusi, email.
   - Pengalaman pengguna: peran, nama tampilan, isi cerita (hanya ditampilkan di halaman publik setelah persetujuan publikasi eksplisit dan moderasi admin), serta email pengirim yang disimpan privat (tidak pernah ditampilkan di halaman publik).

---

## 3. Tujuan & Dasar Pemrosesan

Data diproses untuk:
- Memverifikasi kelayakan profesi/akademik dan mengaktifkan akun oleh admin platform.
- Mengoperasikan workstation radiografi 2D/CBCT, penyimpanan studi, penyusunan laporan, berbagi antar dokter, dan supervisi DPJP.
- Menampilkan atribusi nama dan email pembuat/pengubah hasil kepada kolaborator yang sah (dokter penerima berbagi atau DPJP/mahasiswa terkait).
- Menjaga keamanan aplikasi, penegakan hak akses, pencegahan penyalahgunaan, serta pelacakan penghapusan berkas aktif.
- Mengirimkan komunikasi pembaruan opsional **hanya** apabila pengguna secara sadar mencentang persetujuan opsional terpisah.

Dasar pemrosesan mencakup pelaksanaan layanan/perjanjian, kewajiban hukum fasilitas kesehatan (bila berlaku), kepentingan sah keamanan sistem, serta persetujuan eksplisit (untuk komunikasi opsional dan publikasi pengalaman pengguna) — finalisasi dasar hukum di bawah UU No. 27 Tahun 2022 wajib dikonfirmasi bersama konsultan hukum.

---

## 4. Pengungkapan & Pihak Penerima

- **Kolaborator Sah di Dalam Aplikasi:** Dokter penerima berbagi studi/kasus, anggota klinik berwenang (sesuai peran), DPJP tertugaskan, dan admin platform untuk tinjauan akun/moderasi.
- **Webhook yang Dikonfigurasi Pengguna:** Apabila dokter/admin mengonfigurasi webhook eksternal (HTTPS bertanda tangan HMAC-SHA256), sistem hanya mengirim metadata peristiwa minimal (ID numerik/UUID, modalitas, status, `external_patient_ref` bila tersedia, dan jalur relatif unduhan laporan yang tetap memerlukan autentikasi). Nama pasien dan judul kasus bebas tidak disertakan dalam payload webhook.
- **Subpemroses & Koneksi Eksternal:** Lihat [`subprocessor-register.md`](./subprocessor-register.md) dan rute `/subprocessors`. Serene X-Core **tidak menjual** data pribadi maupun data pasien.

---

## 5. Penyimpanan pada Browser

Browser menyimpan token autentikasi (`localStorage` untuk sesi mandiri; `sessionStorage` untuk sesi embed) dan cache kerja klinis lokal sementara. Saat `Sign Out`, pergantian akun, atau sesi berakhir (`401`), aplikasi menghapus token sesi, draf teks laporan di memori (`typedReportStore`), serta seluruh kunci cache klinis terdaftar pada `localStorage` dan `sessionStorage`. Preferensi UI non-klinis (tema dan kondisi sidebar) dipertahankan pada perangkat.

---

## 6. Lokasi Penyimpanan, Keamanan, Retensi & Penghapusan

- **Lokasi server, database, dan backup:** `[PERLU KONFIRMASI OPERATOR: Negara, region, dan penyedia infrastruktur]`
- **Enkripsi in-transit & at-rest:** `[PERLU KONFIRMASI OPERATOR: Versi TLS/HSTS, enkripsi disk STORAGE_ROOT, enkripsi PostgreSQL & backup]`
- **Retensi & penghapusan aktif vs backup:** Rincian selengkapnya tercantum pada [`data-retention-draft.md`](./data-retention-draft.md) dan `/data-retention`. Penghapusan berlaku pada penyimpanan aktif; salinan cadangan (backup) mengikuti jadwal rotasi operator dan tidak dihapus secara instan.

---

## 7. Hak Subjek Data

Sesuai peraturan perundang-undangan yang berlaku, subjek data berhak mengajukan permintaan informasi, akses, perbaikan, penghentian pemrosesan, penarikan persetujuan, atau penghapusan data melalui `[PERLU KONFIRMASI OPERATOR: Kanal kontak privasi & SLA tanggapan]`. Penulis pengalaman publik juga dapat menarik ceritanya secara mandiri melalui tab **Tarik cerita** pada formulir pengalaman menggunakan email dan kode penarikan (`EXP-…`).
