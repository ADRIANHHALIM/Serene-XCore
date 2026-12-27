# Serene X-Core — Inventaris Data & Tata Kelola Penyimpanan

- **Tanggal Verifikasi:** 2026-12-27
- **Basis Kode:** `security/privacy-data-governance` (`migrations/001`–`016`, `crates/xcore-server`, `crates/xcore-imaging`, `crates/xcore-report`, `frontend/src`)

---

## 1. Inventaris Penyimpanan Database (PostgreSQL)

| Tabel | Kategori Data | Bidang Identitas / Sensitif (PII / Kesehatan) | Pemilik / Pengendali Logis | Kebijakan Hapus & Catatan |
|---|---|---|---|---|
| `xcore_users` | Akun & kredensial | `email`, `password_hash` (Argon2), `full_name`, `phone`, `str_number`, `nidn`, `nim`, `registration_status`, `privacy_acknowledged_at`, `privacy_policy_version`, `terms_version`, `marketing_consent`, `marketing_consent_at` | Operator (Pengendali akun) | Belum ada endpoint penghapusan mandiri akun; retensi akun ditolak/nonaktif menunggu kebijakan operator. |
| `xcore_clinics`, `xcore_clinic_members` | Struktur klinik | `name`, `address`, `role`, `is_active` | Klinik / Operator | Keanggotaan nonaktif langsung mencabut akses lingkup klinik. |
| `xcore_patients` | Profil pasien | `full_name`, `mrn`, `date_of_birth`, `gender`, `phone`, `email`, `notes`, `external_patient_ref` | Dokter / Klinik pengunggah | `DELETE /api/v1/patients/{id}` diblokir (`RESTRICT`) bila masih dirujuk kasus analisis atau riwayat penetapan studi. |
| `imaging_studies`, `imaging_series`, `imaging_study_patient_assignments` | Metadata studi & seri | `original_name` (bisa berisi nama pasien dari folder lokal!), `description`, `study_date`, `metadata` (JSONB: `studyInstanceUid`, `institutionName`, `manufacturer`, `rawSizeInBytes`, kalibrasi), `folder_name`, `size_in_bytes` | Dokter pemilik studi | Diblokir jika dirujuk `xcore_analysis_case_items`, `student_supervisor_approvals` aktif/final, atau berbagi aktif (tanpa konfirmasi). Penghapusan tercatat di `xcore_deletion_jobs`. |
| `study_annotations`, `annotation_snapshots` | Hasil analisis klinis | Koordinat, label pengukuran, temuan gigi/SNOMED, `created_by`, `updated_by`, `reviewed_by` | Pemilik studi + atribusi pembuat | Terhapus cascade saat studi dihapus; peer edit tidak dapat menimpa/menghapus anotasi pengguna lain. |
| `study_implant_plans` | Perencanaan implan & saraf | Posisi/dimensi implan, titik kanal saraf (JSONB), `updated_by`, `version` | Pemilik studi | Terhapus cascade saat studi dihapus; baca memerlukan grant implan eksplisit. |
| `derived_captures` | Tangkapan regio 2D | `title`, `storage_key`, `sha256`, `byte_size`, `provenance_json` | Pemilik studi / pembuat | Penghapusan capture atau studi menghapus blob WebP di disk jika `remaining_refs == 0` dan mengembalikan kuota. |
| `study_dentist_shares`, `study_shares`, `analysis_case_shares` | Otorisasi berbagi | `owner_dentist_id`, `recipient_dentist_id`, `source` (`direct`/`case_bundle`), `can_edit`, `include_implant_plan`, `include_reports`, `note`, `token`, `expires_at`, `revoked_at` | Pemilik studi/kasus | Pencabutan menandai `revoked_at = NOW()` (bukan hard-delete) demi jejak audit; `study_shares` publik dihapus saat dicabut. |
| `student_supervisor_approvals`, `student_approval_events` | Supervisi akademik DPJP | `student_user_id`, `supervisor_dentist_id`, `patient_id`, `study_id`, `analysis_case_id`, `status`, `submission_note`, `decision_note`, `submission_version` | Institusi / DPJP / Mahasiswa | Studi/kasus dengan status `pending`/`revision_requested`/`approved` dilindungi (`409`) dari penghapusan. |
| `xcore_analysis_cases`, `xcore_analysis_case_items`, `xcore_analysis_case_item_renders`, `xcore_analysis_reports`, `xcore_analysis_report_items` | Kasus analisis & laporan | `title`, `clinical_data`, `conclusion`, `findings`, `annotation_snapshot`, `render_storage_path`, `storage_path` (PDF), `checksum` | Pembuat kasus / Klinik | `DELETE /api/v1/x-core/analysis-cases/{id}` menghapus DB + melacak pembersihan direktori `analysis-reports/{case_id}` lewat `xcore_deletion_jobs`. |
| `xcore_storage_plans`, `xcore_storage_quotas` | Kuota akun | `plan_code` (`free` = 10 GiB), `storage_usage`, `storage_limit` | Sistem / Operator | Reservasi atomik saat upload & capture baru; dilepas saat penghapusan selesai. |
| `xcore_deletion_jobs` | Audit penghapusan (Non-PII) | `resource_type`, `resource_id`, `requested_by`, `status`, `storage_targets`, `remaining_targets`, `quota_releases`, `attempts`, `last_error` | Sistem / Admin | Sengaja bebas dari nama pasien, MRN, atau isi klinis. |
| `xcore_webhook_subscriptions`, `xcore_webhook_outbox` | Integrasi eksternal | `target_url`, `secret_key` (server-only), `events`, `payload` (ID numerik/UUID saja), `status`, `last_error` | Dokter / Admin klinik | `secret_key` hanya ditampilkan sekali saat pembuatan; tidak pernah dikirim ke frontend pada `GET`. |
| `xcore_demo_requests` | Formulir demo publik | `full_name`, `institution`, `email`, `created_at` | Operator | Retensi menunggu ketetapan operator. |
| `xcore_experiences` | Testimoni publik | `role`, `name`, `story` (publik setelah moderasi), `email` (privat), `moderation_status`, `publication_consent`, `publication_consent_at`, `publication_consent_version`, `withdrawal_token_hash` | Operator + Penulis | Hanya tayang bila `moderation_status = 'approved'`; penulis dapat menarik mandiri via email + kode penarikan. |

---

## 2. Inventaris Penyimpanan Filesystem (`STORAGE_ROOT`, default `./uploads`)

| Lokasi Relatif di `STORAGE_ROOT` | Jenis Berkas | Berpotensi Memuat PII Pasien? | Dihitung ke Kuota 10 GiB? | Pembersihan Saat Hapus |
|---|---|---|---|---|
| `<folder_name>/*` (mis. `study_{uid}_{uuid}/`) | Berkas sumber asli DICOM / Morita `.vol` / radiograf 2D (disimpan dengan kompresi lossless Zstd bila memenuhi syarat) | **Ya** — header DICOM, private tags, nama berkas asal, dan teks identitas tercetak pada piksel (burned-in). | **Ya** (`imaging_studies.size_in_bytes`, berdasar byte tersimpan di disk setelah kompresi lossless) | Dihapus melalui `xcore_deletion_jobs` saat `DELETE /api/v1/x-core/studies/{id}`. |
| `<folder_name>/.xcore_cache/volume_*.{vti,raw,meta.json}` | Cache volume 3D/MPR turunan | **Tidak langsung** (nilai voxel skalar + metadata spasial; piksel volume tidak membawa header teks DICOM, kecuali bila ada teks burned-in di irisan). | **Tidak** — diatur terpisah oleh `VOLUME_CACHE_MAX_MB` (bawaan **8 GiB** global) dengan eviksi LRU. | Ikut terhapus bersama direktori studi saat studi dihapus, atau dieviksi LRU saat batas 8 GiB terlampaui. |
| `captures/{scope_id}/{sha256[0..2]}/{sha256}.webp` | Tangkapan regio 2D lossless WebP (content-addressed) | **Ya** — dapat memuat piksel dengan label burned-in atau anotasi yang dirender. | **Ya** — hanya bila blob baru (`!deduplicated`); blob terdeduplikasi dihitung `0` byte tambahan. | Dihapus saat `DELETE /captures/{id}` atau `DELETE /studies/{id}` bila `remaining_refs == 0`, lalu kuota dikembalikan. |
| `analysis-reports/{case_id}/renders/{item_id}/*.png` | Render teranotasi & bersih (lossless PNG) | **Ya** — piksel radiograf & anotasi klinis. | **Tidak** (saat ini belum dibebankan ke `xcore_storage_quotas`). | Dihapus melalui `xcore_deletion_jobs` saat `DELETE /analysis-cases/{case_id}`. |
| `analysis-reports/{case_id}/reports/v{ver}-{report_id}.pdf` | Dokumen laporan PDF resmi | **Ya** — nama pasien, MRN, tanggal lahir, jenis kelamin, tanggal pemeriksaan, temuan klinis, gambar lossless. | **Tidak** (saat ini belum dibebankan ke `xcore_storage_quotas`). | Dihapus melalui `xcore_deletion_jobs` saat `DELETE /analysis-cases/{case_id}`. |
| `*.zsttmp`, `*.tmp` | Berkas sementara saat upload / penulisan atomik capture | Ya (sementara selama penulisan). | Tidak (digantikan atau dihapus pada rollback `UploadCleanupGuard`). | Dihapus otomatis pada gagal/sukses; residu abnormal terdeteksi oleh scan orphan admin. |

---

## 3. Tata Kelola Kuota 10 GiB vs `VOLUME_CACHE_MAX_MB` (Phase 7 Audit)

### A. Kuota Akun Free (`10 GiB` = `10.737.418.240` byte)
Terverifikasi pada `migrations/001_standalone_core.sql:149` dan `crates/xcore-server/src/storage_quota.rs`:
- **Termasuk kuota akun:**
  1. Byte tersimpan di disk pada `POST /api/v1/x-core/upload` (sesudah kompresi lossless Zstd) — dicatat di `imaging_studies.size_in_bytes` dan dibebankan ke pemilik studi (`user.id`).
  2. Byte blob lossless WebP baru (tidak terdeduplikasi) pada `POST /api/v1/x-core/studies/{id}/captures` — dibebankan ke pembuat capture.
- **TIDAK termasuk kuota akun (tetap memakai ruang disk server):**
  1. Cache volume 3D turunan (`.vti`/`.raw`/`.meta.json`) — diatur plafon terpisah `VOLUME_CACHE_MAX_MB`.
  2. Render kasus analisis (`analysis-reports/*/renders/*`) dan berkas PDF (`analysis-reports/*/reports/*.pdf`).
  3. Baris data PostgreSQL (anotasi, profil pasien, riwayat persetujuan, outbox webhook).
  4. Berkas yatim (`orphan`) apabila terjadi kegagalan disk parsial sebelum retry selesai.
  5. Penyimpanan cadangan (backup) di tingkat infrastruktur operator.
- **Atribusi studi yang dibagikan:** Studi yang dibagikan kepada dokter penerima **tidak** menggandakan berkas dan **tidak** memotong kuota penerima; seluruh byte sumber tetap diatribusikan ke akun pemilik studi.
- **Perbaikan integritas kuota (Phase 2):** Sebelumnya `delete_study` melepas `disk_size.max(size_in_bytes)` yang salah ikut menghitung cache `.vti` yang tidak pernah dibebankan ke kuota. Kini pelepasan kuota melepas tepat `size_in_bytes` studi + `byte_size` blob capture yang benar-benar tidak lagi dirujuk.

### B. Penegakan `VOLUME_CACHE_MAX_MB`
Terverifikasi pada `crates/xcore-server/src/config.rs:94-123`, `crates/xcore-server/src/conversion.rs:241-251`, dan `crates/xcore-imaging/src/vti.rs:952-1080`:
- Nilai bawaan: **`8192 MiB` (8 GiB)** untuk seluruh cache volume lintas semua studi di bawah `STORAGE_ROOT`.
- Nilai `0`: menonaktifkan batas eviksi (unbounded cache).
- Penegakan aktual: dipanggil otomatis (`enforce_volume_cache_budget`) setiap selesai konversi 3D baru (`convert_study_series`), mengurutkan grup cache terlama menurut `mtime`, dan menghapus grup cache terlama di luar studi yang sedang aktif hingga total berada di bawah batas — **tidak pernah menyentuh berkas DICOM/citra asli**.
- **Catatan batas:** Eviksi tidak berjalan secara berkala (cron); hanya dipicu setelah konversi volume baru berhasil.

### C. Pemisahan Jenis Penyimpanan (Disk Persisten vs RAM vs Browser Cache vs Jaringan)

| Lapisan | Isi Utama | Sifat & Pembersihan |
|---|---|---|
| **Disk Persisten Server (`STORAGE_ROOT` + PostgreSQL)** | Data pasien, DICOM/2D asli, capture, render, PDF, cache volume, audit penghapusan | Persisten hingga dihapus lewat aplikasi (dengan retry) atau dieviksi LRU (khusus cache volume). |
| **RAM Server & Browser** | Buffer konversi 3D, WebGL/VTK textures (`window.__volumeCache`), `typedReportStore` (teks laporan) | Volatil; dibersihkan saat tab ditutup, studi ditutup, atau `Sign Out` (`clearTyped()` + `__volumeCache.clear()`). |
| **Browser Storage (`localStorage` & `sessionStorage`)** | Token sesi, draf anotasi, implant/nerve/measurement lokal, preferensi tema | Kunci klinis (14 prefix + 1 exact key `localStorage`, 2 key `sessionStorage`) dibersihkan saat `Sign Out`, login akun lain, atau sesi 401 lewat `clearClinicalCache.mjs`. Tema & sidebar tetap dipertahankan. |
| **Transfer Jaringan** | Streaming irisan/volume terautentikasi, PDF, aset statis landing (`318.6 KB` desktop / `237.3 KB` mobile sebelum video diputar) | Tidak persisten kecuali di-cache oleh HTTP `Cache-Control` (aset capture memakai `private, immutable`; pengalaman memakai `no-store`). |

---

## 4. Inventaris Penyimpanan Browser (`localStorage` & `sessionStorage`)

| Kunci / Prefix | Lokasi | Kategori | Dibersihkan Saat Logout? |
|---|---|---|---|
| `auth.accessToken`, `auth.refreshToken` | `localStorage` | Token sesi standalone | **Ya** (`clearTokens`) |
| `xcore.embed.mode`, `xcore.embed.accessToken` | `sessionStorage` | Token sesi embed iframe | **Ya** (`clearTokens` saat embed) |
| `xcore.annotationDraft.*`, `xcore.annotations.*`, `xcore.annotationSessions.*` | `localStorage` | Data klinis (anotasi) | **Ya** (`clearClinicalCache.mjs`) |
| `xcore.implants.*`, `xcore.nerve_canals.*`, `xcore.measurements3d.*`, `xcore.clipPlane.*`, `xcore.brushRadius.*`, `xcore.annotationCustomColor` | `localStorage` | Data klinis 3D/MPR (`VolumeViewer3D`, `SliceViewer`) | **Ya** (ditambahkan di Phase 3) |
| `xcore.workspace.look.*`, `xcore.workspace.compared.*`, `xcore.workspace.fit.*`, `xcore.plan2d.*`, `xcore.localPlan.*` | `localStorage` | Status kerja klinis workstation | **Ya** (`clearClinicalCache.mjs`) |
| `xcore.student.seenApprovalDecisions.*` | `localStorage` | Status baca notifikasi akademik | **Ya** (ditambahkan di Phase 3) |
| `xcore.annotationQualityScore`, `gallery-scroll` | `sessionStorage` | State klinis sesi tab | **Ya** (ditambahkan di Phase 3) |
| `xcore.theme`, `xcore.sidebar.collapsed`, `xcore.workspace.prefs` | `localStorage` | Preferensi UI non-klinis | Tidak (disengaja, bebas PII) |
| `xcore.chunk_reload_at` | `sessionStorage` | Penjaga reload chunk basi (timestamp saja) | Tidak (non-PII, TTL 30 detik) |
