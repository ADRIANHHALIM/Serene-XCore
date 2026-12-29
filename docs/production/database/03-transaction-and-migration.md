# DPR-03 — Transaction and Migration Safety (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 04 (`DPR-03`)  
**Modul Diaudit:** `migrations/001`–`018`, `crates/xcore-server/src/lib.rs` (`MIGRATOR`), `crates/xcore-server/src/deletion.rs`, `crates/xcore-server/src/storage_quota.rs`, `crates/xcore-server/src/studies.rs`, `crates/xcore-server/src/implant_plans.rs`, `crates/xcore-server/src/error.rs`  
**Tanggal:** 2026-12-29

---

## 1. Audit Batas Transaksi & Konsistensi

| Alur Klinis / Sistem | Mekanisme Transaksi Aktual | Perilaku Kegagalan & Retry | Status |
|---|---|---|---|
| **Registrasi Studi & Reservasi Kuota** (`studies.rs`, `storage_quota.rs`) | `check_and_reserve_quota` + `UploadCleanupGuard` | Bila upload/scan gagal atau koneksi putus, folder staging dihapus dan kuota dilepas kembali (terverifikasi PSO) | **VERIFIED** |
| **Penghapusan Studi & Pelepasan Kuota** (`deletion.rs`) | Transaksi atomik PSO (`14e1cb2`): pembaruan status job & pelepasan kuota di-commit bersama; job malformed berhenti retry (`9c0f7fc`) | Idempotent saat retry; tidak terjadi double-release kuota | **VERIFIED** |
| **Implant Plan & Nerve Tracing** (`implant_plans.rs`, `008_share_source_and_concurrency.sql`) | Atomic optimistic concurrency berbasis `version` (`UPDATE ... WHERE version = $expected`) | Konflik pembaruan serentak mengembalikan HTTP `409 Conflict` tanpa menimpa data klinis | **VERIFIED** |
| **Deadlock & Pool Timeout** (`error.rs` — `BPH-03`) | `40P01` → `409 Conflict` (`transaction_conflict`); `PoolTimedOut` → `503 Service Unavailable` (`database_busy`) | Klien mendapat kode status yang aman untuk retry tanpa data korup | **VERIFIED** |
| **Audit Log Admin** (`admin_operations.rs`, `018_admin_audit_logs.sql`) | Append-only insert | Tidak mengubah atau menghapus riwayat audit sebelumnya | **VERIFIED** |

---

## 2. Audit Migrasi Startup (`sqlx::migrate!`)

- **Inisialisasi database kosong (`001`–`018`):** Terverifikasi lulus 100% pada `SRPA-02` (lewat `xcore-server` release binary) dan `DPR-01` (lewat `tools/performance/db-baseline.mjs`).
- **Idempotensi & Startup Paralel:** `sqlx::migrate::Migrator` menyimpan checksum setiap migrasi di tabel `_sqlx_migrations` dan memakai PostgreSQL advisory lock saat menjalankan migrasi, sehingga restart berulang maupun 2 instance yang start bersamaan tidak mengeksekusi ulang migrasi yang sudah diterapkan.
- **Kegagalan Migrasi:** `main.rs:50-53` langsung menghentikan proses (`exit(1)`) bila `run_migrations(&pool)` gagal, sehingga aplikasi tidak pernah melayani request di atas schema setengah jadi.
- **Kebijakan Migrasi Produksi:**
  - **DILARANG** mengedit file `migrations/001`–`018` yang sudah pernah diterapkan (akan memicu checksum mismatch).
  - Perubahan schema baru wajib berupa migrasi aditif bernomor berikutnya (`019_*.sql`).
  - Sebelum menjalankan upgrade migrasi di produksi, **wajib** mengambil snapshot/dump `pg_dump --format=custom` terlebih dahulu; jangan pernah menjalankan skrip rollback destruktif secara otomatis.
