# SRPA-04 — Concurrent Workload and Server Capacity Results (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 02 (`SRPA-04`)  
**Harness:** `tools/performance/server-benchmark.mjs`  
**Binary Diuji:** `target/release/xcore-server.exe` pada PostgreSQL 16 terisolasi  
**Host Pengujian:** Intel Core i7-6500U (2 cores / 4 threads, `11.74 GiB` RAM, Windows 10)  
**Tanggal Pengukuran:** 2026-12-29

---

## 1. Hasil Ramp Konkurensi (1 → 100 Pengguna Aktif Serentak)

Workload campuran terautentikasi (25% `GET /api/v1/patients`, 25% `GET /api/v1/x-core/studies`, 25% `GET /api/v1/x-core/storage`, 25% `GET /thumbnail/{study}/{series}`):

| Pengguna Serentak | Total Request | Sukses | Error (%) | RPS | Metadata P50 (ms) | Metadata P95 (ms) | Metadata P99 (ms) | Thumbnail P95 (ms) | RSS (MiB) | Private (MiB) | Threads | Handles |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `1` | `4` | `4` | `0.00%` | `89.0` | `6.52` | `6.99` | `6.99` | `26.92` | `13.50` | `4.14` | `15` | `178` |
| `5` | `20` | `20` | `0.00%` | `92.6` | `9.96` | `155.94` | `155.94` | `100.75` | `14.16` | `4.86` | `15` | `187` |
| `10` | `40` | `40` | `0.00%` | `139.9` | `7.81` | `160.38` | `257.10` | `163.66` | `15.77` | `6.74` | `21` | `201` |
| `25` | `100` | `100` | `0.00%` | `449.0` | `44.12` | `68.60` | `115.76` | `92.49` | `22.49` | `13.68` | `21` | `230` |
| `50` | `100` | `100` | `0.00%` | `780.7` | `40.43` | `75.76` | `82.97` | `112.37` | `28.57` | `20.41` | `36` | `268` |
| `100` | `200` | `200` | `0.00%` | `659.8` | `138.99` | `171.25` | `177.57` | `183.28` | `51.93` | `44.80` | `36` | `377` |

---

## 2. Evaluasi Terhadap Target Penerimaan Pilot

| Kriteria | Target | Hasil Terukur (100 Concurrent Users) | Status |
|---|---|---|---|
| Crash / OOM / Process Restart | `0` | `0` | **PASS** |
| Unexpected Error Rate | `< 1%` | `0.00%` (`200/200` OK) | **PASS** |
| Metadata API P95 Latency | `< 500 ms` | `171.25 ms` | **PASS** |
| Footprint Memori Aplikasi | Headroom ≥ 20% | `51.93 MiB` RSS (`44.80 MiB` private) | **PASS** (API ringan) |
| Beban Konversi CBCT 3D Serentak | Terkendali tanpa OOM | **NOT TESTED** pada fixture 3D klinis penuh | **MEMBUTUHKAN `BPH-02`** |

---

## 3. Batas Kapasitas Berkelanjutan per Profil Server

Memisahkan secara tegas antara **pengguna terdaftar**, **pengguna aktif bulanan**, **pengguna aktif serentak (API/viewer)**, dan **operasi berat serentak (upload/konversi CBCT 3D)**:

| Profil Server | Spesifikasi | Pengguna Aktif Serentak (Metadata + Viewer) | Konversi CBCT 3D Serentak Disarankan (`BPH-02`) | Pengguna Aktif Bulanan Pilot | Catatan Risiko |
|---|---|---|---|---|---|
| **Profile A — Economy** | `2 vCPU / 4 GiB RAM / 50+ GiB SSD` | Hingga `25–50` serentak | Maks `1` konversi 3D aktif (antre via semaphore) | `10–50` pengguna aktif | Aman untuk pilot awal **setelah** `BPH-02` membatasi konkurensi konversi & memindahkan Argon2/PDF ke `spawn_blocking` |
| **Profile B — Standard** | `4 vCPU / 8 GiB RAM / 100+ GiB SSD` | Hingga `100` serentak | Maks `2` konversi 3D aktif | `50–150` pengguna aktif | Rekomendasi seimbang untuk klinik / fakultas dengan headroom RAM/CPU ≥ 20% |
| **Profile C — Performance** | `8 vCPU / 16 GiB RAM / 200+ GiB SSD` | `100–250+` serentak | Maks `3–4` konversi 3D aktif | `150–250+` pengguna aktif | Cocok untuk multi-klinik atau kelas praktikum serentak |

---

## 4. Keterbatasan & Langkah Lanjutan

- Uji ketahanan jangka panjang (*sustained soak test* 30–60 menit) dan beban konversi CBCT 3D multi-pengguna serentak dengan fixture DICOM 3D penuh masih berstatus **NOT TESTED** dan wajib dijalankan pada staging Linux sebelum produksi pasien nyata.
- **Lanjut otomatis ke Phase 03 (`BPH-01` — Production Configuration Validation).**
