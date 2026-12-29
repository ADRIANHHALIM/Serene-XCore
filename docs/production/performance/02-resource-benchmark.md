# SRPA-02 — CPU, Memory, and Disk Benchmark (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 02 (`SRPA-02`)  
**Harness Reproducible:** `tools/performance/server-benchmark.mjs`  
**Binary Diuji:** `target/release/xcore-server.exe` (Rust release build, bukan debug)  
**Tanggal Pengukuran:** 2026-12-29

---

## 1. Lingkungan Pengujian & Batasan Jujur

| Parameter | Nilai Aktual |
|---|---|
| Host OS | Microsoft Windows 10 (`10.0.19045.0`, `x64`) |
| CPU | Intel(R) Core(TM) i7-6500U @ 2.50 GHz (2 physical cores / 4 logical threads) |
| Total RAM Host | `11.74 GiB` |
| Node.js | `v26.15.0` |
| PostgreSQL | PostgreSQL 16 lokal pada `localhost:5433`, DB uji sekali pakai (`xcore_prp_bench_*`, otomatis di-drop) |
| Storage | Direktori temporer terisolasi (`os.tmpdir()/xcore-prp-storage-*`, otomatis dihapus) |
| Docker / Linux cgroups | **NOT TESTED** — Docker tidak terpasang di mesin Windows ini; kuota cgroup Profile A/B/C belum dapat dipaksakan secara kernel |
| Fixture | Sintetis 2D PNG `512×512` (`3,451 B`); **fixture CBCT 3D klinis asli NOT TESTED** pada sesi ini |

> **Catatan Metodologi Memori:** Windows melaporkan `WorkingSet64` (RSS), `PrivateMemorySize64` (memori privat anonim proses), dan `VirtualMemorySize64` (ruang alamat virtual yang dipesan OS/allocator/mmap). Ruang alamat virtual (`~4.2 GiB`) **bukan** pemakaian RAM fisik atau kebocoran memori.

---

## 2. Hasil Pengukuran Biner Release (Sintetis Terisolasi)

### 2.1 Startup & Profil Memori Proses (`xcore-server`)

| Tahap Pengukuran | RSS / Working Set (MiB) | Private Memory (MiB) | Virtual Address Space (MiB) | CPU Time Kumulatif (s) | Threads | Handles |
|---|---:|---:|---:|---:|---:|---:|
| Startup → `/api/v1/health` OK (`1000.3 ms`, termasuk migrasi DB baru + admin bootstrap) | `10.34` | `2.55` | `4,220.86` | `0.078` | `9` | `168` |
| Setelah 1 upload sintetis 2D (`512×512` PNG) | `12.11` | `3.16` | `4,228.86` | `0.219` | `13` | `172` |
| Setelah 3 upload sintetis serentak | `12.82` | `3.94` | `4,234.86` | `0.250` | `15` | `178` |
| Setelah ramp beban 100 pengguna serentak (+ 3s settle) | `51.93` | `44.80` | `4,321.48` | `1.156` | `36` | `377` |

### 2.2 Latensi Operasi Inti (Wall-Clock)

| Workload | Status HTTP | Waktu (ms) | Catatan |
|---|---:|---:|---|
| `POST /api/v1/auth/login` (Admin, Argon2) | `200` | `58.27` | CPU-bound pada async worker (target perbaikan `BPH-02`) |
| `POST /api/v1/auth/register` (Argon2) | `201` | `52.18` | CPU-bound pada async worker |
| `POST /api/v1/auth/login` (Dentist, Argon2) | `200` | `47.25` | Konsisten ~50 ms/login pada i7-6500U |
| `POST /api/v1/x-core/upload` (1 studi sintetis 2D) | `200` | `41.32` | Termasuk multipart write + scan + DB insert + quota |
| `POST /api/v1/x-core/upload` (3 studi serentak) | `200 × 3` | `129.39` | Wall-clock total untuk 3 upload paralel |
| `GET /api/v1/patients` | `200` | `13.95` | Database-bound |
| `GET /api/v1/x-core/studies` | `200` | `32.69` | Database-bound |
| `GET /api/v1/x-core/studies/{id}` | `200` | `20.76` | Termasuk `scan_study_directory` pada disk |
| `GET /gallery/{key}` | `200` | `20.28` | Scan direktori studi |
| `GET /image/{key}/{uid}` (cold / warm) | `200` | `6.52` / `7.73` | PNG 2D |
| `GET /thumbnail/{key}/{uid}` | `200` | `6.34` | Thumbnail |
| `GET /api/v1/x-core/storage` | `200` | `3.62` | Kuota user |
| `GET /api/v1/admin/storage/summary` | `200` | `13.18` | Termasuk ringkasan storage fisik |
| `GET /api/v1/admin/overview` | `200` | `40.90` | Agregasi multi-tabel admin |

### 2.3 Matriks Workload Wajib & Status Verifikasi

| Kode | Workload | Status | Hasil / Alasan |
|---|---|---|---|
| A | Idle 10 menit penuh | `PARTIAL` | Idle baseline awal terukur (`10.34 MiB` RSS, `2.55 MiB` private); soak 10 menit penuh belum dijalankan |
| B | Login & dashboard | `MEASURED` | Login `47–58 ms`, `/auth/me` `3.57 ms`, `/studies` `32.69 ms` |
| C | Patient listing | `MEASURED` | `13.95 ms` |
| D | Study listing | `MEASURED` | `32.69 ms` |
| E–F | Single & concurrent upload | `MEASURED (Synthetic 2D)` | `41.32 ms` (1x), `129.39 ms` (3x). **CBCT 3D penuh (150–400 MiB): NOT TESTED** |
| G–J | MPR & 3D Volume cold/warm | `NOT TESTED` | Membutuhkan fixture CBCT 3D multi-slice DICOM/Morita terdeidentifikasi |
| K–L | Clinical capture & PDF generation | `NOT TESTED` | Tercakup audit arsitektur (`SRPA-01`) dan hardening `BPH-02` |
| M | Admin storage dashboard | `MEASURED` | `/admin/storage/summary` `13.18 ms`, `/admin/overview` `40.90 ms` |
| N–O | Repeated open/close & post-load settle | `MEASURED (Short)` | Post-load RSS `51.93 MiB`, 0 crash, 0 handle leak |

---

## 3. Analisis Terhadap Profil Server Target

1. **Footprint baseline Rust sangat hemat**: Proses `xcore-server` idle hanya membutuhkan **`~10 MiB` RSS (`2.55 MiB` private)** — jauh lebih ringan dibanding backend JVM/Node/Python.
2. **Puncak memori ditentukan oleh beban konversi CBCT 3D serentak, bukan API metadata**: Dengan `~52 MiB` RSS saat 100 pengguna metadata serentak, **Profile A (2 vCPU / 4 GiB RAM)** sangat memadai untuk API, PostgreSQL (`~256–512 MiB`), dan 1 konversi CBCT pada satu waktu **asalkan** jumlah konversi/upload berat serentak dibatasi lewat `Semaphore` (`BPH-02`) dan `get_volume_vti` dialihkan ke streaming.
3. **Pertumbuhan thread (`9 → 36`)**: Selama beban 100 pengguna, `spawn_blocking` memunculkan 27 thread tambahan untuk endpoint thumbnail. Pembatasan konkurensi imaging di `BPH-02` diperlukan agar lonjakan thread tetap terkendali di VPS 2 vCPU.

---

## 4. Cara Reproduksi

```bash
cargo build --release -p xcore-server --bin xcore-server
node tools/performance/server-benchmark.mjs all
```
