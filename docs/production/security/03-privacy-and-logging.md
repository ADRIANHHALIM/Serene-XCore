# SAC-03 — Patient Data Privacy and Operational Logging (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 05 (`SAC-03`)  
**Referensi Privasi:** `docs/privacy/data-inventory.md`, `docs/privacy/remediation-matrix.md`, `docs/privacy/operator-checklist.md`, `docs/privacy/regulatory-gap-analysis.md`  
**Tanggal:** 2026-12-29

---

## 1. Audit Perlindungan Data Klinis & Logging Operasional

| Permukaan | Status Aktual | Pengendalian & Batasan |
|---|---|---|
| **Respons Error HTTP `500`** (`error.rs` — `BPH-03`) | **PROTECTED** | Pesan error internal (termasuk path filesystem / nama file pasien) disamarkan menjadi `"Internal server error"` pada respons HTTP |
| **Konfigurasi & Secret (`config.rs` — `BPH-01`)** | **PROTECTED** | `ServerConfig::fmt::Debug` menyamarkan `database_url`, `jwt_secret`, `admin_bootstrap_password`, dan `ai_telemetry_secret` sebagai `"[REDACTED]"` |
| **Admin Portal Monitoring** (`admin_studies.rs`, `admin_users.rs`) | **PROTECTED** | Endpoint admin meredaksi identitas pasien (nama, MRN, tanggal lahir, citra klinis) dan terverifikasi lewat unit test `admin_studies_classifies_mixed_modalities_and_redacts_patient_phi` |
| **Audit Trail vs Log Operasional** | **SEPARATED** | Jejak audit administratif tersimpan append-only di tabel `xcore_admin_audit_logs` (terpisah dari stdout/stderr operasional) |
| **Testimoni Publik (`experiences.rs`)** | **PROTECTED** | Deteksi otomatis dugaan identifier pasien (`flags_suspected_patient_identifiers_in_public_testimonials`) |
| **Level Log Produksi (`.env.production.example`)** | **CONFIGURED** | `RUST_LOG=info,xcore_server=info,tower_http=warn` (tidak mengaktifkan `tower_http=debug` di produksi agar URI/query token tidak membanjiri log) |

---

## 2. Tanggung Jawab Operator & Batasan Kepatuhan Hukum

- **Retensi & Akses Log:** Batasi akses log container Docker/reverse proxy hanya untuk administrator sistem berwenang; gunakan rotasi log (`max-size: 20m`, `max-file: 5`, retensi maks 30–90 hari sesuai kebijakan institusi).
- **Pemroses Eksternal:** Jika AI Copilot (`XCORE_AGENT_URL`) diaktifkan di produksi, institusi wajib memastikan DPA/kebijakan pemrosesan data disetujui (lihat `docs/privacy/dpa-draft.md` dan `docs/privacy/subprocessor-register.md`).
- **Disclaimer:** Perbaikan teknis ini **tidak secara otomatis** menetapkan kepatuhan hukum (UU PDP / regulasi rumah sakit); peninjauan legal & operasional institusi tetap wajib sebelum operasional data pasien nyata.
