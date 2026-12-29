# BPH-03 — Request Lifecycle and Error Handling (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 03 (`BPH-03`)  
**Modul:** `crates/xcore-server/src/error.rs`, `crates/xcore-server/src/studies.rs`, `crates/xcore-server/src/conversion.rs`  
**Tanggal:** 2026-12-29

---

## 1. Audit Siklus Request & Kebijakan Timeout Terdiferensiasi

| Jalur Request | Timeout / Batas | Perilaku Pembatalan & Pemulihan |
|---|---|---|
| **DB Pool Acquire** | `3s` (dapat dikonfigurasi di `DPR-02`) | `sqlx::Error::PoolTimedOut` kini dipetakan ke **`503 Service Unavailable`** (`code: "database_busy"`) agar klien dapat retry dengan bersih |
| **DB Deadlock (`40P01`)** | Dikelola PostgreSQL | Dipetakan ke **`409 Conflict`** (`code: "transaction_conflict"`) |
| **Upload CBCT Besar (`/api/v1/x-core/upload`)** | `DefaultBodyLimit::max(512 MiB)`, tanpa timeout generik pendek | `UploadCleanupGuard` otomatis menghapus folder staging dan melepaskan reservasi kuota bila koneksi terputus atau gagal di tengah jalan |
| **Streaming Volume (`/volume-source/*/data`, `/volume/{key}`)** | Streaming via `ServeFile`, tanpa timeout generik pendek | Pembatalan klien menghentikan stream file secara langsung tanpa buffer heap penuh |
| **Konversi VTI** | Singleflight per `(study, series, quality)` + global `Semaphore` (`BPH-02`) | Retry dari klien yang sama tidak memicu duplikasi konversi |
| **Internal Server Error (`500`)** | Semua handler | `ApiError::into_response` kini **menyamarkan pesan internal** menjadi `"Internal server error"` pada respons HTTP dan hanya mencatat detail di server log, mencegah kebocoran path filesystem atau detail OS |
| **WebSocket (`/ws/conversion`)** | `broadcast::channel(256)` | `RecvError::Lagged` diabaikan aman; `Close` / disconnect mengakhiri loop cleanly |

---

## 2. Verifikasi Regresi

- Unit test baru `error::tests::internal_error_redacts_filesystem_paths_from_http_response`: memastikan path internal `/data/uploads/...` tidak pernah terkirim ke klien pada HTTP 500.
- Unit test baru `error::tests::pool_timeout_maps_to_service_unavailable`: memastikan `sqlx::Error::PoolTimedOut` mengembalikan HTTP `503`.
