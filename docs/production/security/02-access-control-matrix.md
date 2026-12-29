# SAC-02 — Role and Clinical Access Control Matrix (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 05 (`SAC-02`)  
**Sumber Kebijakan Aktual:** `crates/xcore-domain/src/access_policy.rs`, `crates/xcore-server/src/access_policy.rs`, `crates/xcore-server/src/auth.rs`, `crates/xcore-server/src/lib.rs`  
**Tanggal:** 2026-12-29

---

## 1. Matriks Otorisasi Aktual Berdasarkan Peran & Relasi

| Resource / Endpoint | Platform Admin | Study Owner (Dentist / Student) | DPJP / Supervisor Assigned | Direct Share Recipient (Read / Edit) | Case Bundle Share Recipient | Clinic Member (Same Clinic) | Public Share Token | Unauthenticated |
|---|---|---|---|---|---|---|---|---|
| **Patient Records** (`/api/v1/patients/*`) | Denied (non-klinis) | Read / Write | Read (terkait studi) | Denied | Denied | Read (sesuai scope klinik) | Denied | `401` |
| **Study Metadata & Gallery** (`/api/v1/x-core/studies/*`, `/gallery/*`) | Metadata admin ter-redaksi (`/api/v1/admin/studies`) | Read / Write / Delete | Read-Only (`dpjp_read_only`) | Read (atau Edit jika `can_edit=true`) | Read-Only (`source='case_bundle'`) | Read-Only (`clinic`) | Read-Only (token valid & belum expired) | `401` |
| **Volume / MPR / 2D / Thumbnail** (`/volume-source/*`, `/stream/*`, `/image/*`, `/thumbnail/*`) | Denied | Read | Read-Only | Read | Read-Only | Read-Only | Read-Only (dengan `share_token`) | `401` |
| **Annotations & Captures** (`/annotations`, `/captures`) | Denied | Read / Write / Delete | Read / Review | Read (Write jika `can_edit=true`, hanya milik sendiri) | Read-Only | Read-Only | Denied | `401` |
| **Implant Plan & Nerve Tracing** (`/implant-plan`) | Denied | Read / Write (optimistic `version`) | Read (explicit grant `8E.1A`) | Read (explicit grant `source='direct'`) | Read **hanya** jika `include_implant_plan = TRUE` | Sesuai domain policy | Denied | `401` |
| **Analysis Reports & PDF** (`/reports/*`) | Denied | Read / Generate | Read (jika terhubung) | Denied (kecuali grant case) | Read **hanya** jika `include_reports = TRUE` | Sesuai domain policy | Denied | `401` |
| **Storage Quota** (`/api/v1/x-core/storage`) | Admin summary (`/api/v1/admin/storage/*`) | Milik sendiri | Milik sendiri | Milik sendiri | Milik sendiri | Milik sendiri | Denied | `401` |
| **Admin Portal APIs** (`/api/v1/admin/*`) | **ALLOW** (metadata saja, **tanpa PHI pasien/citra klinis**) | `403 Forbidden` | `403 Forbidden` | `403 Forbidden` | `403 Forbidden` | `403 Forbidden` | `401` | `401` |
| **Embed Session** (`embed_scope`) | — | Terkunci ke `study_id`/`patient_id` & `readonly` sesuai klaim JWT | — | — | — | — | — | `401` |

---

## 2. Verifikasi Regresi Otorisasi

- `admin_monitoring::tests::all_admin_monitoring_endpoints_enforce_security_matrix_and_cross_page_consistency`: **PASS** (memverifikasi `401` unauthenticated, `403` dentist/student pada seluruh endpoint admin).
- `admin_studies::tests::admin_studies_classifies_mixed_modalities_and_redacts_patient_phi`: **PASS** (memverifikasi endpoint admin tidak pernah membocorkan nama/MRN/citra pasien).
- Seluruh penegakan akses dilakukan di **backend Rust** (`require_study_access`, `require_implant_plan_read_access`, `require_case_report_read_access`, `require_patient_access`); UI frontend hanya menyelaraskan visibilitas kontrol.
