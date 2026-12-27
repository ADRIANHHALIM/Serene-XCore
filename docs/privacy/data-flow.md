# Serene X-Core — Peta Alur Data (Data Flow & Trust Boundaries)

- **Tanggal Verifikasi:** 2026-12-27
- **Cakupan:** 15 alur siklus hidup data, batas kepercayaan (*trust boundaries*), dan seluruh koneksi eksternal (*outbound*).

---

## 1. Diagram Arsitektur & Batas Kepercayaan

```mermaid
flowchart LR
  subgraph Client["Perangkat Pengguna (Browser)"]
    LP["Landing & Halaman Hukum\n(/, /privacy, /terms, ...)"]
    AUTH["Auth UI\n(/login, /register)"]
    WS["Portal & Workstation\n(/x-core, 2D/3D, Cases, DPJP)"]
    BS["Browser Storage\n(localStorage / sessionStorage / RAM)"]
  end

  subgraph Server["Server Aplikasi (xcore-server / Rust)"]
    API["Axum REST + WebSocket API\n(JWT + RBAC + Access Policy)"]
    IMG["xcore-imaging\n(DICOM/Morita/Lossless Zstd/WebP)"]
    REP["xcore-report\n(Generator PDF Lossless)"]
    DEL["deletion.rs\n(xcore_deletion_jobs + Retry)"]
    WH["webhooks.rs\n(HMAC-SHA256 + SSRF Guard)"]
  end

  subgraph Data["Penyimpanan Aktif Server"]
    PG[("PostgreSQL\nAkun, Pasien, Izin, Kasus, Audit")]
    FS[("STORAGE_ROOT\nDICOM/2D, Captures, Reports, Volume Cache")]
  end

  subgraph External["Koneksi Eksternal"]
    GF["Google Fonts\n(Browser -> fonts.googleapis.com)"]
    CDN["CDN Media Marketing Opsional\n(VITE_PUBLIC_MEDIA_BASE_URL — kosong default)"]
    HOOK["Endpoint Webhook Klinik\n(HTTPS, dikonfigurasi dokter/admin)"]
    DEVAI["xcore-agent -> Anthropic API\n(DEV ONLY — nol di prod build)"]
  end

  LP --> GF
  LP -. "Opsional (marketing saja)" .-> CDN
  AUTH --> API
  WS --> API
  WS <--> BS
  API --> PG
  API --> IMG --> FS
  API --> REP --> FS
  API --> DEL --> PG
  DEL --> FS
  API --> WH
  WH -- "HTTPS + HMAC-SHA256 (ID saja)" --> HOOK
  WS -. "Hanya Vite dev + VITE_COPILOT_PROXY" .-> DEVAI
```

---

## 2. Alur Penghapusan Aman & Pencabutan Berbagi

```mermaid
sequenceDiagram
  actor Owner as Dokter Pemilik
  participant API as xcore-server (deletion.rs)
  participant PG as PostgreSQL
  participant FS as STORAGE_ROOT

  Owner->>API: DELETE /api/v1/x-core/studies/{id}
  API->>PG: Cek StudyAction::Delete + Kasus + DPJP + Share aktif
  alt Masih terikat kasus / DPJP / share aktif
    API-->>Owner: 409 Conflict (alasan spesifik)
  else Aman dihapus
    API->>PG: TX: Snapshot derived_captures + DELETE imaging_studies + INSERT xcore_deletion_jobs (pending)
    API->>FS: Hapus study_dir + blob capture (remaining_refs == 0)
    alt Semua artefak terhapus & kuota dilepas
      API->>PG: UPDATE xcore_deletion_jobs SET status='completed'
      API-->>Owner: 200 OK (cleanupStatus=completed + backupNotice)
    else Galat I/O atau izin filesystem
      API->>PG: UPDATE xcore_deletion_jobs SET status='partial_cleanup_failed', remaining_targets=[...]
      API-->>Owner: 202 Accepted (deleted=false, retryable=true, jobId)
      Note over Owner,API: Ulangi DELETE atau Admin POST /admin/deletion-jobs/{id}/retry secara idempoten
    end
  end
```

---

## 3. Ringkasan 15 Alur Siklus Hidup Data

| Alur | Masuk (Ingress) | Proses & Penyimpanan | Keluar (Egress / Penerima) | Kontrol Kunci |
|---|---|---|---|---|
| 1. Registrasi & Persetujuan Admin | `POST /api/v1/auth/register` | Hash Argon2, simpan identitas + versi disclosure + status `pending` di `xcore_users`. | `GET /api/v1/admin/registrations` (khusus `platform_admin`). | Wajib `privacy_acknowledged`, password policy, aktivasi manual admin. |
| 2. Autentikasi | `POST /api/v1/auth/login`, `/auth/embed-token` | Verifikasi hash Argon2; terbitkan JWT HS256 (24 jam standalone / ≤15 menit embed). | Token ke browser (`localStorage` / `sessionStorage`). | Akun `pending`/`rejected`/`is_active=false` ditolak `403`/`401`. |
| 3. Profil Pasien | `POST/PATCH /api/v1/patients` atau auto-link DICOM | Simpan di `xcore_patients` terikat `owner_user_id` & `clinic_id`. | Hanya pemilik, klinik berwenang, DPJP terkait, atau penerima kasus terkait. | `require_patient_access` (default deny). |
| 4. Ingesti DICOM/CBCT/2D | `POST /api/v1/x-core/upload` (max 512 MiB) | Sanitasi path, kompresi lossless Zstd, reservasi kuota atomik, scan header DICOM, simpan di `STORAGE_ROOT` + `imaging_studies`. | Event `study.ready` ke webhook bila dikonfigurasi (ID saja). | `UploadCleanupGuard` rollback berkas & kuota jika gagal. |
| 5. Penyimpanan Asli & Turunan | Upload, konversi 3D, capture, render | `STORAGE_ROOT/<folder>`, `captures/`, `analysis-reports/`. | Streaming terautentikasi (`Bearer` / query token / share token). | Path traversal ditolak (`resolve_relative_under_root`, `safe_resolve`). |
| 6. Ekstraksi Metadata | `scan_study_directory` (`dicom.rs`) | Membaca tag DICOM untuk seri, spasial, pasien (bila auto-link). | `GET /metadata/{study_id}`; pada lingkup public share token, `patient_name` & `patient_id` disamarkan (`null`). | Pembatasan PII pada token publik. |
| 7. Cache Volume | `conversion.rs` -> `vti.rs` | Membuat `.vti`/`.raw`/`.meta.json` di `.xcore_cache/`; eviksi LRU global 8 GiB. | Stream volume terautentikasi ke VTK.js di browser. | Tidak pernah menghapus DICOM asli. |
| 8. Implant, Saraf & Anotasi | `PUT /implant-plan`, `POST /annotations` | Simpan di PostgreSQL + cache kerja browser. | Pemilik, DPJP, peer berbagi sesuai izin (`include_implant_plan`, `can_edit`). | Peer edit tidak dapat menimpa/menghapus anotasi pembuat lain (`403`). |
| 9. Laporan & PDF | `PUT /render`, `POST /reports`, `GET /pdf` | Validasi piksel ≥256 px, render PDF lossless ke `analysis-reports/{case_id}/reports/`. | Unduhan PDF (`Content-Type: application/pdf`), webhook `report.generated`. | Diperlukan izin `include_reports = TRUE` bagi penerima kasus. |
| 10. Berbagi Studi Langsung | `POST /studies/{id}/share`, `DELETE /shares/dentists/{rid}` | Catat `study_dentist_shares` (`source='direct'`, `can_edit`). | Dokter terdaftar tujuan; pencabutan melaporkan `stillSharedByCases` & `downloadNotice`. | Cek `StudyAction::ManageShares`. |
| 11. Share Complete Case | `POST/DELETE /analysis-cases/{id}/shares` | Catat `analysis_case_shares` + bundle `source='case_bundle'`. | Dokter penerima sesuai toggle implan & PDF; pencabutan menjaga direct share independen & melaporkannya ke UI. | `require_case_studies_owned` mencegah berbagi ulang studi milik orang lain. |
| 12. Supervisi Mahasiswa–DPJP | `POST /student-supervisors`, `POST /student-approvals/{id}/decision` | Catat pengajuan, versi, riwayat keputusan di `student_supervisor_approvals`. | DPJP tertugaskan saja (baca-saja pada studi); DPJP lain ditolak `403`. | Keputusan final `approved`/`rejected` terkunci (`409`). |
| 13. Testimoni Publik | `POST /api/v1/experiences`, `POST /experiences/withdraw`, Admin moderation | Validasi persetujuan publikasi + guard anti-PII pasien; simpan status `pending` + hash kode penarikan. | `GET /api/v1/experiences` hanya mengembalikan `role`, `name`, `story` yang `approved` (tanpa email). | Moderasi wajib admin + penarikan mandiri penulis. |
| 14. Webhook & Outbound | `POST /api/v1/webhooks` + dispatcher latar belakang | Outbox PostgreSQL, tanda tangan HMAC-SHA256, retry backoff eksponensial. | HTTPS endpoint eksternal (hanya ID & status, tanpa nama/judul bebas). | Role check (non-student), anti-SSRF (URL + DNS + no redirects). |
| 15. Penghapusan & Pencabutan | `DELETE /studies/{id}`, `DELETE /analysis-cases/{id}`, `Admin retry/orphans` | Transaksi DB + `xcore_deletion_jobs` + hapus disk + lepas kuota tepat. | Status teramati (`200` vs `202` retryable) + log non-PII. | Proteksi kasus/DPJP/share aktif; backup dicatat terpisah. |
