# DPR-02 — Connection Pool and Resource Tuning (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 04 (`DPR-02`)  
**Modul:** `crates/xcore-server/src/config.rs` (`DbPoolConfig`), `crates/xcore-server/src/main.rs`  
**Tanggal:** 2026-12-29

---

## 1. Konfigurasi SQLx Pool yang Kini Dapat Disesuaikan

| Variabel Lingkungan | Default | Batas Aman | Tujuan |
|---|---:|---|---|
| `DB_POOL_MAX_CONNECTIONS` | `10` | `2..=50` | Mencegah saturasi koneksi PostgreSQL sekaligus menjaga headroom memori |
| `DB_POOL_MIN_CONNECTIONS` | `1` | `0..=max` | Menjaga 1 koneksi siap pakai tanpa memboroskan RAM backend PostgreSQL saat idle |
| `DB_POOL_ACQUIRE_TIMEOUT_SECS` | `3` | `1..=30` | Fail-fast ke HTTP `503` (`database_busy`) bila pool jenuh |
| `DB_POOL_IDLE_TIMEOUT_SECS` | `300` | `30..=3600` | Melepas koneksi idle agar memori backend PostgreSQL kembali ke OS |
| `DB_POOL_MAX_LIFETIME_SECS` | `1800` | `60..=7200` | Rotasi koneksi berkala mencegah degradasi memori koneksi jangka panjang |

**Keputusan PgBouncer:** **TIDAK diperlukan** untuk arsitektur single-binary `xcore-server` (1 proses dengan `5–15` koneksi sudah jauh di bawah batas `max_connections = 50–100` PostgreSQL, dan penambahan PgBouncer hanya menambah kompleksitas operasional).

---

## 2. Profil Konfigurasi PostgreSQL per Ukuran Server (Berbagi Host dengan `xcore-server`)

Karena `xcore-server` dan PostgreSQL berbagi RAM pada deployment VPS tunggal, memori PostgreSQL **tidak boleh** menghabiskan 50% RAM host; sisakan ruang utama untuk konversi CBCT & filesystem page cache (`mmap`).

| Parameter PostgreSQL | Profile A (`4 GiB RAM`) | Profile B (`8 GiB RAM`) | Profile C (`16 GiB RAM`) | Sifat Alokasi |
|---|---:|---:|---:|---|
| `DB_POOL_MAX_CONNECTIONS` (app) | `8` | `10` | `15` | Koneksi aktif aplikasi |
| `max_connections` (PG) | `40` | `60` | `100` | Global limit koneksi PG |
| `shared_buffers` | `256MB` | `512MB` | `1GB` | **Global** (dibagi seluruh koneksi) |
| `effective_cache_size` | `1GB` | `2GB` | `4GB` | Hint planner (bukan alokasi RAM) |
| `work_mem` | `4MB` | `8MB` | `16MB` | **Per-operasi sort/hash** (bisa berlipat × koneksi aktif!) |
| `maintenance_work_mem` | `64MB` | `128MB` | `256MB` | Per-operasi `VACUUM` / `CREATE INDEX` |
| `autovacuum_max_workers` | `2` | `2` | `3` | Dibatasi agar tidak menyaingi konversi CBCT |

> **Peringatan `work_mem`:** `work_mem` adalah batas **per operator sort/hash dalam satu query**, bukan per koneksi. Menetapkan `work_mem = 4–8MB` melindungi server 4–8 GiB dari lonjakan memori saat query agregasi admin berjalan serentak.
