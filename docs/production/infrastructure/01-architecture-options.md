# HIS-01 — Infrastructure Architecture Comparison (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 06 (`HIS-01`)  
**Basis Bukti:** `SRPA-01`..`SRPA-04`, `DPR-01`..`DPR-04`, `PSO-10`  
**Tanggal:** 2026-12-29

---

## 1. Perbandingan 5 Opsi Arsitektur

| Kriteria | A. Single VPS + Expandable Encrypted SSD | B. Single VPS + Separate Block Storage | C. VPS NVMe + Private Object Storage (S3) | D. Dedicated Server + Encrypted Storage | E. App VPS + Managed PostgreSQL |
|---|---|---|---|---|---|
| **Kompatibilitas Kode Saat Ini (`mmap` + local FS)** | **100% langsung jalan** | **100% langsung jalan** | **TIDAK kompatibel langsung** (butuh refactor staging, cache rebuild, egress/request S3) | **100% langsung jalan** | **100% langsung jalan** |
| **Biaya Bulanan Pilot (IDR)** | **Terendah** (`Rp 250k–750k`) | **Rendah–Menengah** (`Rp 400k–900k`) | Sedang + risiko biaya API/egress/refactor | Tinggi (`> Rp 1.500k–3.000k`) | Sedang–Tinggi (`Rp 800k–1.500k+`) |
| **Kompleksitas Operasional** | **Sangat Rendah** (1 host Docker Compose) | **Rendah** (1 host + 1 mount volume) | Tinggi | Sedang | Sedang |
| **Ekspansi Penyimpanan CBCT** | Terbatas ukuran disk VPS / resize | **Sangat Mudah** (attach/expand block volume) | Tidak terbatas (tetapi butuh kode baru) | Terbatas slot disk fisik | Mudah jika digabung dengan B |
| **Backup & Restore** | Snapshot + `pg_dump` + rsync/restic offsite | Snapshot volume terpisah + `pg_dump` | Built-in durability, tetapi DB tetap terpisah | Manual / RAID + offsite | Automated DB backup + volume snapshot |
| **Residency Data Indonesia** | Ya (DC Jakarta/West Java) | Ya (DC Jakarta/West Java) | Ya (region Jakarta) | Ya | Ya |

---

## 2. Mengapa Tidak Migrasi ke Object Storage (Opsi C) Saat Ini

Sesuai bukti `SRPA-01` & `PSO-10`, `xcore-imaging` memakai **`MmapVolume` (memory-mapped file)** dan `ServeFile` pada filesystem lokal untuk latensi slice MPR `< 10 ms` dan streaming zero-buffer. Migrasi ke S3/Object Storage hanya demi tarif per-GB yang lebih murah akan:
- Membutuhkan refactor backend besar (staging download, re-hydration cache, konsistensi delete/orphan).
- Menambah latensi cold-open CBCT dan biaya request/egress.
- Tidak ekonomis untuk pilot 10–100 pengguna aktif (`~66–664 GiB` file klinis per tahun).

---

## 3. Rekomendasi Arsitektur per Tahap

| Tahap | Arsitektur Direkomendasikan | Alasan |
|---|---|---|
| **Development** | Lokal (Windows/macOS/Linux + PostgreSQL lokal) | Biaya Rp 0, iterasi cepat |
| **Internal Staging** | **Opsi A** (Single VPS `2 vCPU / 4 GiB RAM / 50–80 GiB SSD`) | Cukup untuk validasi Docker + TLS + uji beban sintetis |
| **Initial Pilot (PUF FTI)** | **Opsi B** (Single VPS `2–4 vCPU / 4–8 GiB RAM` + Separate Block Storage `100–200 GiB` + backup terenkripsi) | Masuk target anggaran `Rp 500k–750k/bln`, 100% kompatibel kode saat ini, storage CBCT mudah diperbesar tanpa ganti server |
| **Small Clinical Deployment** | **Opsi B** (`4 vCPU / 8 GiB RAM` + Block Storage `250–500 GiB`) | Headroom CPU/RAM ≥ 20% dengan maks 2 konversi CBCT serentak |
| **Institutional Deployment** | **Opsi E + B** (`8 vCPU / 16 GiB RAM` + Managed PostgreSQL + Block Storage `1–2 TiB` + backup offsite terenkripsi) | Isolasi DB, SLA lebih tinggi, siap > 100 pengguna aktif |
