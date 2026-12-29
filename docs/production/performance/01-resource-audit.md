# SRPA-01 — Resource Architecture Audit (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 02 (`SRPA-01`)  
**Baseline Commit:** `5b9848062502f7f56bd5ede3056aea497a89824d`  
**Tanggal Audit:** 2026-12-29  
**Lingkup:** Audit arsitektur eksekusi backend (`crates/xcore-server`, `crates/xcore-imaging`, `crates/xcore-report`, `crates/xcore-domain`), tanpa perubahan kode produksi spekulatif.

---

## 1. Ringkasan Eksekutif

Serene-XCore berjalan sebagai **single-binary Rust/Axum** (`xcore-server`) yang melayani REST API, WebSocket progres konversi, proxy AI Copilot (`/copilot/*`), serta SPA React + VTK.js statis (`FRONTEND_DIST_DIR`), dengan satu instance PostgreSQL 16 dan penyimpanan berkas klinis persisten lokal (`STORAGE_ROOT`). Rendering 3D VTK.js berjalan di browser klien, sehingga server **tidak membutuhkan GPU** — beban server didominasi oleh:

1. **Ingesti & kompresi upload CBCT/DICOM/Morita** (CPU + Disk I/O + RAM sementara).
2. **Konversi volume 3D (`DICOM`/`Morita` → `.vti` + `.raw` + `.meta.json`)** (CPU paralel via Rayon + RAM alokasi volume penuh + Disk write).
3. **Pemindaian direktori studi (`scan_study_directory`)** yang dipanggil ulang pada beberapa endpoint metadata/gallery/detail.
4. **Hashing/verifikasi password Argon2** dan **pembuatan PDF laporan** yang saat ini dieksekusi langsung pada worker thread async Tokio (bukan `spawn_blocking`).
5. **Streaming volume mentah vs pembacaan penuh `.vti`**: `get_volume_source_data` sudah streaming via `ServeFile`, sedangkan `get_volume_vti` (tanpa `Range`) masih melakukan `tokio::fs::read` penuh ke RAM.

---

## 2. Arsitektur Runtime & Siklus Eksekusi

| Komponen | Lokasi Sumber | Konfigurasi Aktual | Catatan Resource |
|---|---|---|---|
| Runtime Async | `crates/xcore-server/src/main.rs:11` | `#[tokio::main]` default multi-thread (jumlah worker = jumlah logical CPU, blocking pool default maks 512 thread) | Tidak ada batas eksplisit `worker_threads` / `max_blocking_threads` |
| HTTP Server | `crates/xcore-server/src/main.rs:94` | `axum::serve(listener, app).with_graceful_shutdown(...)` | Graceful shutdown pada `Ctrl+C` dan `SIGTERM` (Unix) |
| Pool PostgreSQL | `crates/xcore-server/src/main.rs:42-45` | `PgPoolOptions::new().max_connections(10).acquire_timeout(3s)` | Hardcoded (belum configurable lewat env), belum ada `idle_timeout` / `max_lifetime` eksplisit |
| Volume Cache Prune Startup | `crates/xcore-server/src/main.rs:24-39` | `VOLUME_CACHE_MAX_MB` default `8192` MiB (8 GiB), dipanggil via `spawn_blocking` saat startup | Hanya pruning saat startup + saat selesai konversi; tidak membatasi puncak selama konversi serentak |
| Webhook Dispatcher | `crates/xcore-server/src/main.rs:82-84`, `webhooks.rs:699` | 1 task `tokio::spawn` background menerima `watch::Receiver<bool>` shutdown | Terkendali, bersih berhenti saat shutdown |
| Upload Body Limit | `crates/xcore-server/src/lib.rs:230` | `DefaultBodyLimit::max(512 * 1024 * 1024)` pada `/api/v1/x-core/upload`; `40 MiB` pada render; `32 MiB` pada capture & copilot proxy; `4 KiB` pada publik | Multipart dibaca bertahap ke file disk, namun kompresi & scan pasca-upload belum dibatasi semaphore global |
| Parallelism (Rayon) | `studies.rs:658`, `dicom.rs:818`, `vti.rs:415,419`, `morita.rs:498` | Global Rayon thread pool (default = semua logical CPU) | Tidak ada pembatasan konkurensi lintas-request (`Semaphore`), sehingga beberapa konversi/upload serentak berbagi & memperebutkan seluruh core |

---

## 3. Inventaris Beban Kerja (Workload Inventory)

| # | Workload | Pemicu (Endpoint / Event) | Modul Penanggung Jawab | Profil Resource | Pola Eksekusi & Konkurensi | Risiko | Peluang Optimasi |
|---|---|---|---|---|---|---|---|
| 1 | **Startup & Prune Cache** | Boot proses | `main.rs`, `xcore-imaging::vti` | Disk metadata I/O | `spawn_blocking` sekali saat startup | Rendah | Pertahankan; dokumentasikan waktu startup |
| 2 | **Login & Register (Argon2)** | `POST /api/v1/auth/login`, `/register` | `auth.rs:530-544,839,1018` | **CPU-bound + ~19 MiB RAM/call** | **Blocking langsung di async worker Tokio** (tanpa `spawn_blocking`) | **Tinggi** (pada 2 vCPU, burst login memblokir event loop HTTP) | Pindahkan `hash_password` / `verify_password` ke `spawn_blocking` + batasi konkurensi |
| 3 | **JWT Auth Middleware (`/me` & setiap request)** | Semua endpoint terautentikasi | `auth.rs` (`AuthenticatedUser`) | CPU ringan + 1 query DB ringan | Async | Rendah | Pertahankan |
| 4 | **Patient & Study Listing** | `GET /api/v1/patients`, `/api/v1/x-core/studies` | `patients.rs`, `studies.rs` | Database-bound + JSON serialization | Async via SQLx pool (max 10) | Rendah–Sedang | Validasi ulang di `DPR-01` & `DPR-02` |
| 5 | **Study Detail / Gallery / Metadata / Instances** | `GET /api/v1/x-core/studies/{id}`, `/gallery/{key}`, `/metadata/{key}`, `/instances/{key}/{uid}` | `studies.rs:1042`, `imaging.rs:236,578,663,734` | **Disk-bound + CPU parsing DICOM header** | `spawn_blocking` memanggil `scan_study_directory` (Rayon `par_iter` di `dicom.rs:818`) | **Sedang–Tinggi** (scan berulang pada folder ratusan slice DICOM) | Audit caching/pembatasan scan di `BPH-02` (tanpa mengubah `xcore-imaging` yang dibekukan) |
| 6 | **Upload CBCT / DICOM / Morita + Zstd** | `POST /api/v1/x-core/upload` | `studies.rs:628,653,852` | **Disk-bound + CPU-bound (Zstd level 3 via Rayon) + Network ingress** | Multipart async → `spawn_blocking` scan → `spawn_blocking` + Rayon `par_iter` Zstd → `tokio::spawn` konversi VTI | **Tinggi** (tanpa batas konkurensi global; banyak upload serentak bisa menjenuhkan 2–4 vCPU & disk) | Tambahkan `Semaphore` terbatas untuk pemrosesan upload/konversi berat (`BPH-02`) |
| 7 | **Konversi Volume 3D (VTI + RAW)** | Otomatis pasca-upload & on-demand `/volume/{key}`, `/volume-source/{key}` | `conversion.rs`, `xcore-imaging::vti`, `morita.rs` | **CPU-bound + Memory-bound (alokasi buffer volume penuh ratusan MiB) + Disk write** | Singleflight per `(study, series, quality)` via `ConversionManager`, namun **tidak ada batas jumlah studi berbeda yang dikonversi serentak** | **Sangat Tinggi** (OOM di server 4 GiB RAM jika 3–4 CBCT besar dikonversi bersamaan) | Tambahkan global `Semaphore` konversi (mis. 1–2 permit pada 4 GiB, configurable via env) di `BPH-02` |
| 8 | **MPR Slice Streaming** | `GET /stream/{key}/slice/{axis}/{index}` | `imaging.rs:276-374`, `mmap_slice.rs` | Disk page-cache + CPU ringan (reslice + JPEG encode) | `spawn_blocking` + `MmapVolume::open` (file-backed mmap, rendah anonymous RAM) | Rendah–Sedang | Pertahankan `MmapVolume`; pantau open FD & page cache di `SRPA-02` |
| 9 | **Volume Source Delivery (`AnalysisWorkspace`)** | `GET /api/v1/x-core/volume-source/{key}/data` | `imaging.rs:934-960` | Network egress + Disk sequential read | Async streaming via `tower_http::services::ServeFile` (mendukung `Range`, **0 buffer penuh di RAM**) | Rendah | Sudah optimal; pertahankan |
| 10 | **Legacy VTI Delivery (`?ws=0`)** | `GET /volume/{key}` | `imaging.rs:1019-1199` | **Memory-bound (full `Vec<u8>` via `tokio::fs::read` di baris 1168 bila tanpa `Range`)** + Network egress | Async; membaca seluruh berkas `.vti` ke RAM bila klien tidak mengirim `Range` | **Sedang–Tinggi** (lonjakan RAM sebesar ukuran `.vti` per klien serentak) | Ganti jalur non-Range ke streaming (`ServeFile` / `ReaderStream`) di `BPH-02`/`SRPA-03` |
| 11 | **Thumbnail & Preview & 2D Image** | `GET /thumbnail/...`, `/preview/...`, `/image/...`, `/api/v1/x-core/image-source/...` | `imaging.rs:375,454,1204,1257` | CPU decoding + Disk read | `spawn_blocking` per request | Sedang | Pertahankan; ukur latensi & transfer di `SRPA-02`/`SRPA-03` |
| 12 | **PDF Report Generation** | `POST /api/v1/analysis-cases/{id}/reports/generate` | `analysis_reports.rs:346`, `xcore-report` | **CPU-bound + RAM sementara (render gambar + PDF)** | **Berjalan langsung di async handler tanpa `spawn_blocking`** | **Sedang** (memblokir worker Tokio saat generate PDF) | Pindahkan perakitan PDF ke `spawn_blocking` + batasi konkurensi (`BPH-02`) |
| 13 | **Storage Quota & Admin Storage Dashboard** | `GET /api/v1/x-core/storage`, `/api/v1/admin/storage/*` | `storage_quota.rs`, `admin_storage.rs` | DB query + `WalkDir` fisik (cached TTL di `admin_storage.rs:406`) | `spawn_blocking` untuk `scan_physical_storage_sync` dengan cache | Rendah–Sedang | Validasi query DB di `DPR-01` |
| 14 | **Study/Case Deletion & Orphan Scan** | `DELETE /api/v1/x-core/studies/{id}`, `/api/v1/admin/storage/orphans` | `deletion.rs:179,212,828` | Disk delete + DB transaction | `spawn_blocking` untuk filesystem cleanup | Sedang (PSO mencatat transaksi terbuka saat I/O hapus) | Perkuat batas transaksi di `DPR-03` |
| 15 | **WebSocket Progres Konversi** | `GET /ws/conversion` | `conversion.rs` | Memory sangat ringan (`broadcast::channel(256)`) | Async | Rendah | Pastikan penutupan bersih saat shutdown (`BPH-04`) |
| 16 | **Webhook Outbox Dispatcher** | Background polling DB + HTTP outbound (`reqwest`) | `webhooks.rs:699` | Network outbound + DB polling ringan | 1 background task `tokio::spawn` dengan shutdown `watch` | Rendah | Sudah proteksi SSRF (`is_forbidden_webhook_ip`) + HMAC-SHA256 |
| 17 | **AI Copilot Proxy** | `/copilot/{*path}` | `ai_usage.rs` | Network proxy + body limit 32 MiB | Async HTTP proxy | Rendah–Sedang | Validasi timeout & header forwarding di `BPH-03` |

---

## 4. Temuan Prioritas Tinggi untuk Fase Berikutnya

1. **Tidak ada batas konkurensi global (`Semaphore`) untuk beban imaging berat** (`upload`, `convert_study_series`, Zstd compression, PDF generation). Ini adalah risiko OOM terbesar pada **Profile A (2 vCPU / 4 GiB RAM)**.
2. **Operasi CPU-bound berjalan di async worker Tokio**: `Argon2` (`auth.rs:530-544`) dan `generate_report` (`analysis_reports.rs:346`) perlu dipindahkan ke `spawn_blocking`.
3. **Buffering penuh di RAM pada `get_volume_vti`** (`imaging.rs:1168`): `tokio::fs::read(&vti_path)` membaca seluruh file `.vti` ke heap ketika request tidak memakai `Range`.
4. **Konfigurasi produksi belum memvalidasi secret/fallback secara ketat** (`config.rs:41` memiliki default `"xcore-dev-secret-change-in-production"`, `main.rs:43` hardcode `max_connections(10)`).
5. **Area Terlindungi (Workstation Freeze)**: Temuan terkait `crates/xcore-imaging/**` (seperti `dicom.rs:818` Rayon `par_iter`, `vti.rs:415`, `morita.rs:498`, `storage_io.rs:42`) dicatat sebagai referensi read-only. Seluruh pembatasan konkurensi pada Phase 03 akan diterapkan di lapisan `crates/xcore-server` tanpa memodifikasi `crates/xcore-imaging/**`.

### WORKSTATION FROZEN — OWNER REVIEW REQUIRED
- Tidak ada file di `frontend/src/pages/dentist-portal/x-core/**` maupun `crates/xcore-imaging/**` yang dimodifikasi pada langkah ini.
- Observasi read-only di `crates/xcore-imaging/**`: `dicom.rs`, `vti.rs`, dan `morita.rs` memakai global Rayon thread pool; mitigasi aman pada `BPH-02` dilakukan melalui pembatasan konkurensi (`Semaphore`) di `crates/xcore-server`.

---

## 5. Langkah Lanjutan

Lanjut ke **SRPA-02 — CPU, Memory and Disk Benchmark** menggunakan binary release (`cargo build --release -p xcore-server`) dan fixture sintetis terisolasi pada PostgreSQL uji.
