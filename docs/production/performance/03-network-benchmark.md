# SRPA-03 — Network and Bandwidth Audit (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 02 (`SRPA-03`)  
**Sumber Pengukuran:** `tools/performance/server-benchmark.mjs` terhadap `target/release/xcore-server.exe`  
**Tanggal Pengukuran:** 2026-12-29

---

## 1. Pengukuran Aktual Payload, TTFB, dan Header Cache

| Endpoint | HTTP | Payload (Bytes) | TTFB (ms) | Total (ms) | `Cache-Control` Aktual | `Content-Type` | Catatan Privasi & Efisiensi |
|---|---:|---:|---:|---:|---|---|---|
| `GET /api/v1/health` | `200` | `143` | `1.47` | `1.71` | *(kosong)* | `application/json` | Non-klinis, sangat ringan |
| `GET /api/v1/auth/me` | `200` | `364` | `3.40` | `3.57` | *(kosong)* | `application/json` | Sebaiknya `no-store` (target `SAC-04`) |
| `GET /api/v1/patients` | `200` | `45` (1 pasien) | `13.69` | `13.95` | *(kosong)* | `application/json` | Data pasien — wajib `private, no-store` di `SAC-04` |
| `GET /api/v1/x-core/studies` | `200` | `4,064` (4 studi) | `32.48` | `32.69` | *(kosong)* | `application/json` | ~1 KiB/studi; wajib `private, no-store` |
| `GET /api/v1/x-core/studies/{id}` | `200` | `1,364` | `20.54` | `20.76` | *(kosong)* | `application/json` | Detail 1 studi + `series_cards` |
| `GET /gallery/{key}` | `200` | `535` | `20.11` | `20.28` | *(kosong)* | `application/json` | Daftar seri disk |
| `GET /image/{key}/{uid}` | `200` | `3,451` (PNG 512²) | `6.34` | `6.52` | `private, max-age=3600` | `image/png` | Aman dari shared cache publik; PNG sudah terkompresi |
| `GET /thumbnail/{key}/{uid}` | `200` | `3,451` | `6.14` | `6.34` | `private, max-age=300` | `image/png` | Aman dari shared cache publik |
| `GET /api/v1/x-core/storage` | `200` | `111` | `3.44` | `3.62` | *(kosong)* | `application/json` | Ringan |
| `GET /api/v1/admin/storage/summary` | `200` | `1,175` | `13.01` | `13.18` | *(kosong)* | `application/json` | Admin only |
| `GET /api/v1/admin/overview` | `200` | `3,465` | `40.77` | `40.90` | *(kosong)* | `application/json` | Admin only |

---

## 2. Audit Streaming, Kompresi, dan Transfer Volume 3D

1. **Workstation Utama (`AnalysisWorkspace` → `/api/v1/x-core/volume-source/{key}/data`)**:
   - Menggunakan `tower_http::services::ServeFile` (`crates/xcore-server/src/imaging.rs:947`), sehingga mendukung **HTTP streaming tanpa full-file RAM buffer**, `Range`, dan header `Cache-Control: private, max-age=3600`.
   - Frontend (`useSourceVolume.js`) menyimpan 2 volume terakhir di memori RAM tab (`KEEP = 2`), sehingga perpindahan antar-view (MPR/3D/CPR/implant) dalam 1 sesi **tidak mengunduh ulang** volume penuh.
2. **Legacy VTI (`?ws=0` → `/volume/{key}`)**:
   - Untuk request dengan header `Range`, server hanya membaca rentang byte yang diminta.
   - Untuk request **tanpa** header `Range`, `crates/xcore-server/src/imaging.rs:1168` masih memanggil `tokio::fs::read(&vti_path)` (memuat seluruh file ke `Vec<u8>` sebelum dikirim). Ini ditandai untuk perbaikan streaming pada `BPH-02`.
3. **Kompresi Gzip/Brotli di Reverse Proxy**:
   - **Aktifkan** kompresi hanya untuk aset statis teks (`JS`, `CSS`, `HTML`, `SVG`) dan JSON API.
   - **Jangan** kompres ulang `image/png`, `image/jpeg`, `application/pdf`, atau `.vti`/`.raw` biner besar yang sudah terkompresi/entropi tinggi agar tidak memboroskan CPU server (`DSR-02`).

---

## 3. Estimasi Waktu Unduh Volume CBCT pada Berbagai Kecepatan Jaringan

Asumsi ukuran transfer volume raw/VTI CBCT tipikal: **120 MiB** (studi standar) dan **250 MiB** (FOV besar), dengan efisiensi TCP/TLS ~85% + RTT 30 ms:

| Bandwidth Klien | Throughput Efektif (~85%) | Unduh Volume 120 MiB | Unduh Volume 250 MiB | Unduh Radiograf 2D (3 MiB) |
|---|---:|---:|---:|---:|
| `10 Mbps` | `1.06 MiB/s` | `~113 dtk` | `~235 dtk` | `~2.8 dtk` |
| `20 Mbps` | `2.13 MiB/s` | `~56 dtk` | `~117 dtk` | `~1.4 dtk` |
| `50 Mbps` | `5.31 MiB/s` | `~23 dtk` | `~47 dtk` | `~0.6 dtk` |
| `100 Mbps` | `10.63 MiB/s` | `~11 dtk` | `~24 dtk` | `~0.3 dtk` |

> **Catatan:** Simulasi throttle jaringan browser (`10/20/50/100 Mbps`) secara live adalah **NOT TESTED**; angka di atas adalah kalkulasi deterministik dari ukuran transfer biner dan overhead TCP/TLS.

---

## 4. Proyeksi Konsumsi Bandwidth Bulanan (Ingress vs Egress)

Asumsi operasional per pengguna aktif per bulan (pilot klinik/fakultas kedokteran gigi):
- **Upload (Ingress):** 4 studi CBCT baru (`150 MiB` rata-rata) + 8 studi 2D (`4 MiB`) = **`~0.63 GiB` ingress/user/bulan**.
- **Download (Egress):** 12 pembukaan volume CBCT (`120 MiB` rata-rata, hanya sekali per pembukaan workstation — bukan per klik slice MPR) + 40 radiograf 2D (`3 MiB`) + 15 PDF (`2 MiB`) + metadata/thumbnail/SPA (`50 MiB`) = **`~1.64 GiB` egress/user/bulan**.

| Pengguna Aktif / Bulan | Ingress / Bulan | Egress / Bulan | Total Transfer / Bulan | Kecukupan Kuota VPS Standar (1–4 TB/bln) |
|---:|---:|---:|---:|---|
| `10` | `6.3 GiB` | `16.4 GiB` | `22.7 GiB` | Sangat longgar (< 2.5% dari 1 TB) |
| `25` | `15.8 GiB` | `41.0 GiB` | `56.8 GiB` | Sangat longgar (< 6% dari 1 TB) |
| `50` | `31.5 GiB` | `82.0 GiB` | `113.5 GiB` | Sangat longgar (~11% dari 1 TB) |
| `100` | `63.0 GiB` | `164.0 GiB` | `227.0 GiB` | Aman (~23% dari 1 TB) |
| `250` | `157.5 GiB` | `410.0 GiB` | `567.5 GiB` | Aman pada paket ≥ 1 TB/bulan |

---

## 5. Temuan Keamanan Cache

- Endpoint citra (`/image`, `/thumbnail`, `/volume-source/*/data`) sudah memakai `Cache-Control: private, max-age=...`, mencegah kebocoran ke CDN/proxy bersama.
- Endpoint JSON klinis (`/api/v1/patients`, `/api/v1/x-core/studies`, `/api/v1/auth/me`) saat ini belum menyertakan `Cache-Control: no-store`. Akan diterapkan di `SAC-04`.
