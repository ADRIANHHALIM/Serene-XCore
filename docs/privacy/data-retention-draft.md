# Kebijakan Retensi, Penghapusan & Cadangan Data Serene X-Core (Draf)

- **Status Dokumen:** `DRAF BELUM DITERBITKAN — Durasi retensi & jadwal backup wajib diisi operator dan ditinjau konsultan hukum.`
- **Versi:** `v0.9-draft`
- **Tanggal Efektif:** `[PERLU KONFIRMASI OPERATOR: Tanggal berlaku resmi]`
- **Rute Publik Aplikasi:** `/data-retention`

---

## 1. Semantik Penghapusan Data pada Penyimpanan Aktif

1. **Perlindungan Catatan yang Masih Dibutuhkan:**
   - Studi tidak dapat dihapus (`409 study_in_use`) selama masih dirujuk oleh kasus analisis (`xcore_analysis_case_items`).
   - Studi atau kasus analisis tidak dapat dihapus (`409 study_in_approval_workflow` / `case_in_approval_workflow`) bila terikat pada catatan pengajuan atau persetujuan DPJP dengan status `pending`, `revision_requested`, atau `approved`.
   - Studi yang masih memiliki berbagi aktif (`study_dentist_shares` atau `study_shares` belum kedaluwarsa) diblokir (`409 study_has_active_shares`) sampai pemilik mencabut berbagi atau mengonfirmasi pencabutan secara eksplisit (`force_revoke_shares=true`).
2. **Konsistensi Database & Filesystem yang Teramati (`xcore_deletion_jobs`):**
   - Setiap penghapusan studi atau kasus dicatat sebagai pekerjaan penghapusan tanpa PII pada tabel `xcore_deletion_jobs`.
   - Sistem menghapus direktori studi (`STORAGE_ROOT/<folder_name>` — mencakup berkas asli, thumbnail, dan cache volume studi tersebut), blob tangkapan 2D (`captures/...`) yang jumlah rujukannya turun ke `0`, atau direktori laporan kasus (`analysis-reports/{case_id}`), lalu melepaskan tepat jumlah kuota byte yang dibebankan.
   - **Tidak Pernah Melaporkan Tuntas Bila Disk Gagal:** Jika penghapusan berkas di filesystem mengalami galat (mis. izin akses atau berkas terkunci), sistem menandai status `partial_cleanup_failed`, mengembalikan HTTP `202 Accepted` (`deleted: false, retryable: true`), dan mencatat kode galat ter-sanitasi tanpa identitas pasien.
   - **Retry Idempoten & Deteksi Berkas Yatim:** Permintaan hapus ulang oleh pemohon atau `POST /api/v1/admin/deletion-jobs/{id}/retry` oleh admin hanya mengulang target tersisa tanpa melepas kuota ganda. Admin dapat memeriksa berkas sisa secara baca-saja melalui `GET /api/v1/admin/storage/orphans`.

---

## 2. Perbedaan Penyimpanan Aktif vs Cadangan (Backup)

- Penghapusan melalui aplikasi bekerja pada **penyimpanan aktif** (database PostgreSQL aktif dan direktori `STORAGE_ROOT` aktif).
- Penghapusan aktif **tidak menjanjikan penghapusan instan dari salinan cadangan (backup)**. Salinan backup bersifat periodik untuk pemulihan bencana dan baru hilang saat melewati masa kedaluwarsa/rotasi backup operator.
- **Konfigurasi Backup Produksi:** `[PERLU KONFIRMASI OPERATOR: Frekuensi snapshot/backup harian/mingguan, enkripsi backup, lokasi geografis backup, dan durasi rotasi sebelum tertimpa]`

---

## 3. Matriks Retensi per Kategori Data (Menunggu Konfirmasi Operator)

| Kategori Data | Lokasi Penyimpanan | Jadwal Retensi Target | Catatan Regulasi / Operasional |
|---|---|---|---|
| Profil pasien, studi radiografi asli, anotasi, implan, laporan PDF | PostgreSQL + `STORAGE_ROOT` | `[PERLU KONFIRMASI OPERATOR]` | Jika dipakai sebagai bagian Rekam Medis Elektronik fasyankes, perhatikan kewajiban minimal **25 tahun** sejak kunjungan terakhir pasien (Permenkes No. 24 Tahun 2022 Ps. 39). |
| Cache volume 3D turunan (`.vti`/`.raw`/`.meta.json`) | `STORAGE_ROOT/<folder>/.xcore_cache/` | Otomatis dieviksi LRU saat melewati plafon global `VOLUME_CACHE_MAX_MB` (bawaan **8 GiB**), atau terhapus bersama studi | Tidak mengurangi kuota akun 10 GiB; tidak menyentuh DICOM asli. |
| Akun pengguna aktif | PostgreSQL (`xcore_users`) | Selama akun aktif + `[PERLU KONFIRMASI OPERATOR]` pasca penutupan | Memerlukan prosedur penutupan/penghapusan akun terverifikasi. |
| Pendaftaran akun ditolak (`rejected`) | PostgreSQL (`xcore_users`) | `[PERLU KONFIRMASI OPERATOR: mis. 30–90 hari setelah penolakan]` | Saat ini belum ada pembersihan otomatis di kode. |
| Catatan supervisi mahasiswa & keputusan DPJP | PostgreSQL (`student_supervisor_approvals`) | `[PERLU KONFIRMASI OPERATOR bersama FKG/RSGM]` | Dilindungi dari penghapusan sepihak selama aktif/disetujui. |
| Outbox pengiriman webhook | PostgreSQL (`xcore_webhook_outbox`) | `[PERLU KONFIRMASI OPERATOR: mis. 30 hari]` | Hanya berisi ID/status (tanpa nama pasien/judul bebas). |
| Log aplikasi & audit penghapusan (`xcore_deletion_jobs`) | Log server + PostgreSQL | `[PERLU KONFIRMASI OPERATOR: mis. 90–365 hari]` | Bebas dari nama pasien dan MRN. |
| Permintaan demo (`xcore_demo_requests`) | PostgreSQL | `[PERLU KONFIRMASI OPERATOR]` | Data kontak prospek. |
| Pengalaman publik (`xcore_experiences`) — disetujui / ditolak / ditarik | PostgreSQL | Selama persetujuan publikasi aktif; segera disembunyikan saat ditarik + `[PERLU KONFIRMASI OPERATOR]` untuk penghapusan permanen email arsip | Penarikan mandiri tersedia kapan saja via kode referensi. |

---

## 4. Evaluasi Alur De-Identifikasi untuk Riset, Akademik & Pemasaran

Untuk studi yang akan dipakai dalam demonstrasi, pendidikan lintas institusi, riset, atau aset pemasaran publik:
- **Peringatan Teknis Penting:** Menghapus tag header DICOM semata (`PatientName`, `PatientID`, `PatientBirthDate`) **tidak menjamin anonimisasi** karena:
  1. *Private DICOM tags* pabrikan (mis. J.Morita, Carestream, Sirona) dapat menyimpan ulang identitas pasien atau nomor seri institusi.
  2. Piksel radiograf 2D (panoramik/sefalometri) dan irisan CBCT kerap memiliki teks identitas pasien yang tercetak langsung pada piksel (*burned-in annotations*).
  3. Nama berkas dan nama folder lokal (`original_name`) dapat memuat nama pasien atau tanggal lahir.
  4. Rekonstruksi 3D wajah/tengkorak dari CBCT berbidang pandang luas (large FOV) berpotensi memungkinkan identifikasi ulang secara visual.
- **Rekomendasi Alur:** Lakukan de-identifikasi pra-unggah terpisah (penghapusan tag standar + *private tags* + pembersihan *burned-in pixels* + penggantian nama folder + verifikasi visual manusia) sebelum mengunggah ke lingkungan demo/riset, tanpa mengubah berkas diagnostik pasien asli.
