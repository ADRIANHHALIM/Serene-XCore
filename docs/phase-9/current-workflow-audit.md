# Phase 9A — Audit Workflow & Inventarisasi Resource Aktual

- **Baseline SHA:** `60f959b019d1ce9aa6beb19dad3631a1d24bfb19`
- **Status:** Audit dokumentasi (tidak ada perubahan perilaku aplikasi pada Phase 9A).

## 1. Inventarisasi Backend & Migrations Aktual

Migration terakhir saat ini adalah **`009_device_scales.sql`** (total 9 migration, bukan 008):

| Migration | Isi Utama |
| :--- | :--- |
| `001_standalone_core.sql` | `xcore_users`, `xcore_clinics`, `xcore_clinic_members`, `xcore_patients`, `xcore_storage_quotas` |
| `002_imaging_and_annotations.sql` | `imaging_studies`, `imaging_series`, `study_annotations`, `annotation_snapshots`, `study_shares`, `study_dentist_shares` |
| `003_analysis_cases_and_reports.sql` | `xcore_analysis_cases`, `xcore_analysis_case_items`, `xcore_analysis_case_item_renders`, `xcore_analysis_reports` |
| `004_webhooks_and_outbox.sql` | Webhook subscriptions & transactional outbox |
| `005_derived_captures.sql` | Derived 2D captures (`xcore_derived_captures`) |
| `006_student_role_and_dpjp_approvals.sql` | Role `student`, `xcore_analysis_cases.supervisor_dentist_id`, tabel `student_supervisor_approvals` |
| `007_workflow_readiness.sql` | Status `revision_requested`, `submission_version`, `decision_history`, tabel `study_implant_plans`, tabel `analysis_case_shares` |
| `008_share_source_and_concurrency.sql` | Kolom `study_dentist_shares.source` (`'direct'` \| `'case_bundle'`) |
| `009_device_scales.sql` | Tabel `xcore_device_scales` (kalibrasi piksel per mesin X-ray dan ukuran citra) |

Modul backend utama di `crates/xcore-domain` dan `crates/xcore-server`:

- `crates/xcore-domain/src/access_policy.rs`: Fungsi murni `evaluate_study_access`, `evaluate_case_access`, `evaluate_case_access_with_dpjp`, `evaluate_same_clinic_share_eligibility`, `evaluate_public_share_token`, `evaluate_patient_access`.
- `crates/xcore-server/src/auth.rs`: `authenticate_token_str` selalu memuat ulang `xcore_users` (`is_active`, `roles`) dan `xcore_clinic_members` (`is_active`) dari PostgreSQL pada setiap request sehingga perubahan role/membership langsung berlaku pada sesi JWT aktif. Embed tokens diblokir dari workflow approval via `forbid_embed()`.
- `crates/xcore-server/src/access_policy.rs`: Resolver otorisasi berbasis DB (`require_study_access`, `require_case_studies_owned`, `require_patient_access`, `require_eligible_share_recipient`, `require_implant_plan_read_access`).
- `crates/xcore-server/src/student_approvals.rs`: Endpoint `/api/v1/student-supervisors`, `/api/v1/student-supervisors/dentists`, `/api/v1/student-approvals`, `/api/v1/student-approvals/{id}/decision`, `/api/v1/student-approvals/{id}/resubmit`, `/api/v1/student-approvals/{id}/detail`.
- `crates/xcore-server/src/shares.rs`: Study share (`direct`), public token share, dan complete case share (`analysis_case_shares` + `study_dentist_shares` dengan `source = 'case_bundle'`).
- `crates/xcore-server/src/analysis_cases.rs`: CRUD kasus analisis, `list_cases`, `get_case`, `has_case_report_read_access`, `require_case_report_read_access`, `check_case_access_with_shares`.
- `crates/xcore-server/src/analysis_reports.rs`: Pembuatan PDF versi immutable dan download `/api/v1/x-core/analysis-cases/{case_id}/reports/{report_id}/pdf`.
- `crates/xcore-server/src/implant_plans.rs`: Penyimpanan terpusat `study_implant_plans` dengan optimistic concurrency (`expectedVersion`, `428` jika kosong, `409` jika stale).
- `crates/xcore-server/src/annotations.rs`: Penyimpanan, review, dan snapshot anotasi/pengukuran (`study_annotations`, `annotation_snapshots`).
- `crates/xcore-server/src/device_scales.rs`: `PUT /api/v1/x-core/studies/{id}/device-scale` (dibatasi ke pemilik klinik studi atau pemilik studi independen dengan `StudyAction::Write`).
- `crates/xcore-server/src/captures.rs`, `studies.rs`, `imaging.rs`, `patients.rs`, `lib.rs`: Pengelolaan capture, studi, streaming volume/citra, pasien, dan router/CORS.

## 2. Audit Frontend & Routing Workstation Terbaru

Workstation default saat ini adalah **`AnalysisWorkspace`** (`frontend/src/pages/dentist-portal/x-core/workspace/AnalysisWorkspace.jsx`), bukan legacy `VolumeViewer3D.jsx`. Di `frontend/src/pages/dentist-portal/x-core/components/Viewer3D.jsx`:

- `const NEW_WORKSPACE = new URLSearchParams(window.location.search).get('ws') !== '0';`
- Semua pembukaan studi normal (2D maupun 3D CBCT) oleh student, radiologist, recipient, maupun DPJP (`/?studyId=...&readOnly=1`) diarahkan ke **`AnalysisWorkspace`**. Legacy viewer tetap tersedia hanya lewat `?ws=0`, derived capture, comparison pane, atau `analysisCaseContext` capture mode.

File frontend kunci yang diaudit:

- `frontend/src/pages/dentist-portal/x-core/index.jsx` — Entry point X-Core, propagate `effectiveReadOnly` (termasuk `?readOnly=1&studyId=...`) dan `analysisContext`.
- `frontend/src/pages/dentist-portal/x-core/components/Viewer3D.jsx` — Routing ke `AnalysisWorkspace`, fetch status `dpjpSubmission`, pembukaan `SubmitToDpjpModal`.
- `frontend/src/pages/dentist-portal/x-core/workspace/AnalysisWorkspace.jsx` — Host workspace (`useApproval`, `useStoredObjects`, `useStoredPlan`, `Report`).
- `frontend/src/pages/dentist-portal/x-core/workspace/useApproval.js` — Role `student` (dari viewer wrapper) atau `supervisor` (`Boolean(study.readOnly) && isDentistUser(user)` memanggil `listDpjpApprovals('all')`).
- `frontend/src/pages/dentist-portal/x-core/workspace/useStoredObjects.js` — Jembatan objek workspace ke `hooks/usePersistentAnnotations.js` (`study_annotations`).
- `frontend/src/pages/dentist-portal/x-core/workspace/useStoredPlan.js` — Sinkronisasi implan & nerve canal ke `study_implant_plans` dengan `expected_version`.
- `frontend/src/pages/dentist-portal/x-core/workspace/officialReport.mjs` & `components/Report.jsx` — Draft laporan PDF resmi di workspace.
- `frontend/src/pages/dentist-portal/x-core/workspace/state/reportWords.mjs` — Cache in-memory (`typed` Map) untuk teks laporan yang belum di-PDF-kan.
- `frontend/src/pages/dentist-portal/x-core/StudentApprovalsPage.jsx` — Inbox DPJP (`Student Approval`) & daftar student (`My Submissions`), read-only detail gallery, decision history, approve/revision/reject.
- `frontend/src/pages/dentist-portal/x-core/components/SubmitToDpjpModal.jsx` — Modal submit/resubmit dari workstation atau gallery.
- `frontend/src/pages/dentist-portal/x-core/components/AssignStudyPatientModal.jsx` — Assign pasien + opsi assign DPJP untuk student.
- `frontend/src/pages/dentist-portal/x-core/components/Gallery.jsx` — Daftar studi (`Semua` / `Milik Saya` / `Shared With Me`), direct study share modal, dan navigasi ke `Analysis Cases`.
- `frontend/src/features/x-core-analysis/AnalysisCaseWorkspace.jsx` — Daftar/editor `Analysis Case`, `Share Complete Case`, panel `Submit Case` DPJP untuk student, daftar laporan PDF, dan `openItem`.
- `frontend/src/pages/dentist-portal/x-core/utils/studentApprovalsApi.js` — API client untuk student approvals, implant plans, dan case shares.
- `frontend/src/contexts/AuthContext.jsx` — Login, register, logout, embed bootstrap.

## 3. Alur Academic Workflow Aktual (`Student` → `DPJP`)

1. **Pilih Pasien & Studi:** Student memilih pasien di Gallery (`AssignStudyPatientModal`) atau langsung membuka studi di `AnalysisWorkspace`.
2. **Pilih DPJP:** Daftar DPJP dari `GET /api/v1/student-supervisors/dentists` (hanya user aktif ber-role `dentist`; akun `@xcore.test` difilter untuk pengguna non-test).
3. **Submit Case:** Bisa dilakukan dari `SubmitToDpjpModal` (dipicu `.ws-submit` `Kirim ke DPJP` di `AnalysisWorkspace` atau tombol `Submit DPJP` di Gallery), `AssignStudyPatientModal`, atau `AnalysisCaseWorkspace`.
4. **Resource Diterima DPJP:** `GET /api/v1/student-approvals/{id}/detail` melakukan isolasi ketat berdasarkan `study_id`, `analysis_case_id`, atau `patient_id` (tidak membocorkan studi/kasus student lain). Mengembalikan `studies`, `series`, `analysisCases`, `annotations`, dan `implantPlans`.
5. **Membuka Workstation:** Link `Open Viewer (Read-Only)` di `StudentApprovalsPage.jsx` membuka `/?studyId={id}&readOnly=1`, yang memuat **`AnalysisWorkspace`** dalam mode `readOnly = true` dengan panel `Tinjauan` (`ApprovalPanel.jsx`).
6. **Keputusan, Revisi, Resubmit & Lock:** Status mendukung `pending`, `revision_requested`, `approved`, `rejected`. `decide_student_approval` memakai `WHERE status = 'pending' AND submission_version = $5` (atomic optimistic lock). `resubmit_student_approval` hanya mengizinkan `status = 'revision_requested'` dan menaikkan `submission_version + 1`. Keputusan final `approved` dan `rejected` tidak dapat ditimpa (`409 Conflict`).
7. **Temuan Celah:** Lihat `GAP-9B-01`, `GAP-9B-02`, dan `GAP-9B-03` di [gap-analysis.md](./gap-analysis.md).

## 4. Alur Clinical Workflow & Inventarisasi Resource Workstation

1. **Kepemilikan:** Studi dimiliki oleh `imaging_studies.dentist_id`; kasus analisis dimiliki oleh `xcore_analysis_cases.created_by`. `require_case_studies_owned` memastikan hanya pemilik semua studi di dalam kasus yang boleh membagikannya.
2. **Sharing & Cross-Clinic:** Direct study share (`POST /x-core/studies/{id}/share`) mendukung same-clinic via `recipientDentistId` atau lintas klinik via `email` (`resolve_dentist_recipient_by_email`). Case share (`POST /x-core/analysis-cases/{id}/shares`) mendukung `recipientDentistId` atau `email` lintas klinik dengan toggle `includeImplantPlan` dan `includeReports`, sekaligus membuat baris `study_dentist_shares` dengan `source = 'case_bundle'`.
3. **Revoke:** `DELETE /x-core/analysis-cases/{id}/shares/{recipient_id}` mencabut `analysis_case_shares.revoked_at` dan **hanya** mencabut `study_dentist_shares` dengan `source = 'case_bundle'` yang tidak lagi dicakup oleh active case share lain. Direct share (`source = 'direct'`) dipertahankan utuh.
4. **Temuan Celah:** Lihat `GAP-9C-01`, `GAP-9C-02`, `GAP-9D-01`, `GAP-9D-02`, `GAP-9D-03`.

### Inventarisasi Lengkap Resource Workstation

| Resource | Lokasi Storage | Identifier | Pemilik | Read Policy | Write Policy | Sharing Behavior | Revocation Behavior | Existing Tests |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Patient** | `xcore_patients` | `patient_id` | `owner_user_id` | Owner / same-clinic | Owner / same-clinic dentist | Tidak ikut di-share lintas klinik lewat direct share; nama pasien tampil di case detail | Ikut batas `case_access` / `study_access` | `patients_and_quota.rs`, `access_policy.rs` |
| **Study Metadata & Imaging (2D / CBCT)** | `imaging_studies`, `imaging_series`, `STORAGE_ROOT` | `study_id`, `series_uid` | `dentist_id` | Owner / direct share / case share / DPJP / clinic portal | Owner only | `direct` atau `case_bundle` (`analysis_case_shares`) | Atomic revoke `case_bundle`; `direct` tetap aktif | `studies.rs`, `imaging_endpoints.rs`, `shares.rs`, `workflow_readiness.rs` |
| **Annotations & Measurements** | `study_annotations` | `id`, `(study_id, series_uid, viewer_type, source_instance_key)` | `created_by` (study `dentist_id`) | Sama dengan Study Read | **Gap:** saat ini `case_bundle` masih lolos `StudyAction::Annotate` (`GAP-9D-01`), dan peer direct dapat menimpa baris owner (`GAP-9D-02`) | Ikut saat study dapat dibaca | Ditolak saat grant terakhir dicabut | `annotations.rs`, `workspace_contract.rs` |
| **Annotation Snapshots** | `annotation_snapshots` | `id`, `(study_id, series_uid)` | `created_by` | Sama dengan Study Read | **Gap:** sama dengan di atas (`GAP-9D-01`, `GAP-9D-02`) | Ikut saat study dapat dibaca | Ditolak saat grant terakhir dicabut | `annotations.rs` |
| **Implant Plan & Nerve Canal** | `study_implant_plans` | `(study_id, series_uid)`, `version` | `imaging_studies.dentist_id` | `require_implant_plan_read_access` (Owner / Clinic / DPJP / `direct` / case share `include_implant_plan=TRUE`) | Owner only + `expectedVersion` (`409` stale) | Controlled via `includeImplantPlan` | Ditolak `403` begitu di-OFF-kan atau di-revoke | `workflow_readiness.rs` (`8e1`, `8e1a`, `8e2`) |
| **Derived Captures** | `xcore_derived_captures`, `STORAGE_ROOT` | `capture_id`, `study_id` | `created_by` | Study Read | Study Write (Owner only) | Terbaca jika study dapat dibaca | Ditolak saat grant terakhir dicabut | `derived_captures.rs` |
| **Device Scale** | `xcore_device_scales` | `(clinic_id \| owner_user_id, device_key)` | Clinic / Owner | Applied on image read | Study Write + `require_scale_owner` | Tidak dapat diubah recipient | N/A | `device_scales.rs` |
| **Analysis Case & Items** | `xcore_analysis_cases`, `xcore_analysis_case_items` | `case_id`, `item_id` | `created_by` | Owner / clinic portal / active `analysis_case_shares` / assigned DPJP (`GAP-9B-03`) | Owner only | Share via `analysis_case_shares` | `revoked_at` → `403` pada request berikutnya | `analysis_cases.rs`, `workflow_readiness.rs` |
| **PDF Report Metadata & Bytes** | `xcore_analysis_reports`, `STORAGE_ROOT` | `report_id`, `version`, `checksum` | `xcore_analysis_cases.created_by` | `require_case_report_read_access` (`include_reports=TRUE` atau Owner / Clinic / DPJP) | Owner only (`DRAFT`/`FINAL`) | Controlled via `includeReports`; `reports` dikosongkan di `get_case` bila denied | `403` pada list & download; PDF yang sudah diunduh ke perangkat penerima tidak dapat dihapus jarak jauh | `analysis_reports.rs`, `workflow_readiness.rs` |
| **Academic Approvals & History** | `student_supervisor_approvals` | `id`, `submission_version`, `decision_history` | `student_user_id` ↔ `supervisor_dentist_id` | Student pengaju & assigned DPJP | Student (submit/resubmit), Assigned DPJP (decide pending only) | Tidak dapat di-share | Final decision immutable (`409`) | `workflow_readiness.rs`, `academic-workflow.spec.mjs`, `workspace-review.spec.mjs` |
| **Client-Side Cache & Drafts** | `localStorage` (`xcore.*`), `reportWords.mjs` `typed` Map, `__volumeCache` | per `study.id` | Browser user session | Lokal browser | Lokal browser | Tidak pernah dipakai untuk cross-account sharing | **Gap:** belum dibersihkan saat `logout()` (`GAP-9D-03`) | Belum ada test logout cleanup |
