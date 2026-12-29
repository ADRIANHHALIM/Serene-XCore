# BPH-02 — CPU and Memory Workload Control (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 03 (`BPH-02`)  
**Modul:** `crates/xcore-server/src/conversion.rs`, `crates/xcore-server/src/auth.rs`, `crates/xcore-server/src/imaging.rs`  
**Tanggal:** 2026-12-29

---

## 1. Masalah Terukur dari SRPA-01 / SRPA-02

1. **Konversi volume 3D serentak tidak dibatasi secara global**: `ConversionManager` sebelumnya sudah memiliki *singleflight* per `(study_id, series_uid, quality)`, tetapi 3–4 studi berbeda dapat dikonversi bersamaan dan memicu lonjakan CPU + RAM (OOM pada VPS 4 GiB).
2. **Argon2 berjalan langsung di Tokio async worker (`auth.rs`)**: Setiap login/register (~50 ms CPU + ~19 MiB RAM) memblokir worker thread HTTP saat terjadi lonjakan login bersamaan.
3. **Pembacaan penuh `.vti` ke heap RAM (`imaging.rs:1168`)**: Permintaan `GET /volume/{key}` tanpa header `Range` sebelumnya memanggil `tokio::fs::read(&vti_path)`, mengalokasikan seluruh berkas `.vti` (ratusan MiB) di memori proses.

---

## 2. Perubahan Pengendalian Beban Kerja

| Area | Implementasi | Dampak Resource |
|---|---|---|
| **Global Conversion Semaphore** (`conversion.rs`) | Menambahkan `Arc<tokio::sync::Semaphore>` pada `ConversionManager` dengan variabel lingkungan `MAX_CONCURRENT_CONVERSIONS` (default konservatif: `1` untuk ≤2 vCPU, `2` untuk 3–6 vCPU, `3` untuk ≥7 vCPU; clamp `1..=8`) | Mencegah OOM dari konversi CBCT paralel pada Profile A (`4 GiB RAM`) tanpa menghambat API ringan |
| **Async Offload Argon2** (`auth.rs`) | Menambahkan `hash_password_async` dan `verify_password_async` via `tokio::task::spawn_blocking` pada `login`, `register`, dan `ensure_bootstrap_admin` | Async worker HTTP tetap responsif meskipun ada burst login |
| **Streaming `.vti` Tanpa Buffer Penuh** (`imaging.rs`) | Mengganti `tokio::fs::read(&vti_path)` di `get_volume_vti` dengan `tower_http::services::ServeFile` sambil mempertahankan seluruh header klinis (`X-Volume-*`, `ETag`, `Cache-Control`, `Accept-Ranges`) | Menghapus lonjakan heap sebesar ukuran penuh `.vti` per klien |

---

## 3. Batasan & Area Terlindungi

- `crates/xcore-imaging/**` dan `frontend/src/pages/dentist-portal/x-core/**` tetap **tidak diubah** (zero protected diff).
- Kualitas VTK, resolusi gambar, dan kompresi lossless Zstd tetap 100% utuh.
