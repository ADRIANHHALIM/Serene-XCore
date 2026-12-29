# DPR-01 — Database Baseline and Query Performance (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 04 (`DPR-01`)  
**Harness Reproducible:** `tools/performance/db-baseline.mjs`  
**Engine:** PostgreSQL 16 (isolated temporary database `xcore_prp_db_*`, otomatis di-drop)  
**Fixture Sintetis:** `10,000` akun (`xcore_users`), `20,000` studi (`imaging_studies`), `3,000` capture (`derived_captures`)  
**Tanggal Pengukuran:** 2026-12-29

---

## 1. Hasil `EXPLAIN (ANALYZE, BUFFERS)` pada Skala 10k Akun / 20k Studi / 3k Capture

| Query | Node Utama | Planning (ms) | Execution (ms) | Rows | Shared Hit Blocks | Shared Read Blocks | Penilaian |
|---|---|---:|---:|---:|---:|---:|---|
| `studies_by_dentist_ordered` | `Limit` | `8.387` | `1.400` | `2` | `12` | `0` | **Sangat Baik** (< 2 ms) |
| `storage_quota_sum_by_user` | `Aggregate` | `5.706` | `0.710` | `1` | `7` | `0` | **Sangat Baik** (< 1 ms) |
| `captures_by_study` | `Index Scan` | `6.723` | `0.956` | `1` | `7` | `0` | **Sangat Baik** (terindeks) |
| `admin_users_filter_approved` | `Limit` | `4.309` | `0.079` | `25` | `3` | `0` | **Sangat Baik** (< 0.1 ms) |
| `admin_storage_top_users` (join 10k×20k) | `Limit` | `17.246` | `64.044` | `25` | `1,262` | `0` | **Baik** (< 65 ms untuk agregasi admin penuh) |

---

## 2. Ukuran Fisik Tabel & Indeks (Skala 10k / 20k / 3k)

| Tabel | Table Size | Index Size | Total Size | Rata-Rata / Baris |
|---|---:|---:|---:|---:|
| `imaging_studies` (`20,000` baris) | `2.85 MiB` | `1.38 MiB` | `4.23 MiB` | `~222 B` |
| `xcore_users` (`10,000` baris) | `2.16 MiB` | `1.37 MiB` | `3.52 MiB` | `~369 B` |
| `derived_captures` (`3,000` baris) | `0.80 MiB` | `0.55 MiB` | `1.34 MiB` | `~470 B` |
| **Total Database (`18` migrasi)** | — | — | **`19.32 MiB`** | — |

---

## 3. Kesimpulan & Keputusan Schema

- Seluruh 18 migrasi (`001`–`018`) tereksekusi bersih pada database kosong.
- Indeks existing sudah menjaga seluruh query klinis utama di bawah **2 ms** dan agregasi admin penuh di bawah **65 ms** pada skala 10,000 akun.
- **Tidak ada perubahan schema/indeks spekulatif** yang diperlukan pada langkah ini; optimasi sebelumnya dipertahankan 100%.
