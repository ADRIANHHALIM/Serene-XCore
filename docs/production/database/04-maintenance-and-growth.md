# DPR-04 — Database Growth and Maintenance (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 04 (`DPR-04`)  
**Basis Pengukuran:** `DPR-01` (`19.32 MiB` total DB untuk `10,000` user, `20,000` studi, `3,000` capture)  
**Tanggal:** 2026-12-29

---

## 1. Proyeksi Kapasitas Database Metadata vs Penyimpanan File Klinis

Berkas DICOM, Morita, `.vti`, `.raw`, capture, dan PDF disimpan di **filesystem persisten (`STORAGE_ROOT`)**, sedangkan PostgreSQL hanya menyimpan metadata relasional, kuota, audit log, dan JSON anotasi/implant plan.

Asumsi per pengguna (rata-rata tahunan): `20` studi (`4` CBCT @ `150 MiB` + `16` 2D @ `4 MiB` = `~664 MiB` file klinis/user) + `30` capture + `50` anotasi/audit rows (~`20 KiB` metadata PG + WAL overhead 2.5×):

| Skala Pengguna | Estimasi Studi | Ukuran DB PostgreSQL (Metadata + Indeks + WAL) | Estimasi File Klinis (`STORAGE_ROOT`, 1 Tahun) | Kesimpulan |
|---:|---:|---:|---:|---|
| `100` | `2,000` | `~25–50 MiB` | `~66 GiB` | Metadata PG sangat kecil; disk didominasi file CBCT |
| `500` | `10,000` | `~100–200 MiB` | `~332 GiB` | Masih sangat ringan untuk PostgreSQL 16 tunggal |
| `1,000` | `20,000` | `~200–400 MiB` | `~664 GiB` | Butuh block storage tambahan untuk `/data/uploads` |
| `10,000` | `200,000` | `~1.5–3.0 GiB` | `~6.6 TiB` | Metadata PG tetap < 3 GiB; butuh arsitektur storage multi-TB |

---

## 2. Query Pemantauan Operasional (Read-Only)

```sql
-- 1. Ukuran tabel & indeks terbesar
SELECT relname, pg_size_pretty(pg_total_relation_size(relid)) AS total_size
FROM pg_catalog.pg_statio_user_tables
ORDER BY pg_total_relation_size(relid) DESC LIMIT 15;

-- 2. Pemantauan dead tuples & aktivitas autovacuum
SELECT relname, n_live_tup, n_dead_tup, last_autovacuum, last_autoanalyze
FROM pg_stat_user_tables
ORDER BY n_dead_tup DESC LIMIT 15;

-- 3. Pemantauan koneksi aktif & transaksi berjalan lama (> 30 detik)
SELECT pid, state, now() - xact_start AS xact_age, left(query, 80) AS query_head
FROM pg_stat_activity
WHERE datname = current_database() AND state <> 'idle'
ORDER BY xact_age DESC NULLS LAST;
```

---

## 3. Kebijakan Durabilitas & Pemeliharaan

- **Wajib aktif (jangan pernah dinonaktifkan):** `fsync = on`, `synchronous_commit = on`, `full_page_writes = on`, `autovacuum = on`.
- **Backup prasyarat:** `pg_dump --format=custom --compress=6` harian ke lokasi terpisah terenkripsi + uji restore berkala pada database uji terisolasi (terkoordinasi dengan `docs/production/storage/09-recovery-and-backup.md`).
- **Alerting kapasitas:** Peringatan disk pada utilisasi **75%** dan kritis pada **85%** (tersedia di Admin Portal Storage Monitoring).
