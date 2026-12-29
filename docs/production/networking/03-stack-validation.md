# DSR-03 — End-to-End Production Stack Validation (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 07 (`DSR-03`)  
**Binary Diuji:** `target/release/xcore-server.exe` (pasca-hardening Phase 03–05)  
**Tanggal:** 2026-12-29

---

## 1. Perbandingan Benchmark Release Binary (Before vs After Hardening)

Diukur menggunakan `node tools/performance/server-benchmark.mjs all` pada host yang sama (`i7-6500U`, 2 cores / 4 threads, PostgreSQL 16 lokal terisolasi):

| Metrik (100 Pengguna Serentak) | Before (`SRPA-02`/`04`) | After (`BPH`+`DPR`+`SAC`) | Delta | Status |
|---|---:|---:|---:|---|
| Throughput (RPS) | `659.8` | `732.9` | `+11.1%` | **PASS** |
| Metadata P50 Latency | `138.99 ms` | `119.34 ms` | `-14.1%` | **PASS** |
| Metadata P95 Latency | `171.25 ms` | `159.53 ms` | `-6.8%` | **PASS** (< 500 ms) |
| Thumbnail P95 Latency | `183.28 ms` | `174.99 ms` | `-4.5%` | **PASS** |
| Error Rate | `0.00%` | `0.00%` | `0.00%` | **PASS** (< 1%) |
| Peak RSS / Private RAM | `51.93 / 44.80 MiB` | `51.16 / 44.03 MiB` | `-0.77 MiB` | **PASS** |
| Threads / Handles | `36 / 377` | `31 / 359` | `-5 / -18` | **PASS** |
| `Cache-Control` `/api/v1/*` JSON | *(kosong)* | `no-store` | Diterapkan | **PASS** |
| `Cache-Control` Citra Biner | `private, max-age=...` | `private, max-age=...` | Dipertahankan | **PASS** |

---

## 2. Matriks Validasi Stack 25 Poin (Jujur: Teruji vs `NOT TESTED`)

| Kategori Validasi | Status di Host Windows Lokal | Catatan |
|---|---|---|
| Startup biner release, migrasi DB 001–018, health/readiness, login/register, patient/study list, upload sintetis 2D, gallery, image/thumbnail, admin monitoring, error sanitization | **PASS** | Terverifikasi live via `server-benchmark.mjs` & 41 Rust tests (`39` lib + `2` storage) |
| Database 10k user / 20k study / 3k capture (`EXPLAIN ANALYZE`) | **PASS** | Terverifikasi live via `db-baseline.mjs` (< 2 ms klinis, 64 ms admin) |
| Docker Compose build, Caddy TLS live, reverse proxy streaming, container restart/recreation, persistent volume survival, WebSocket via Caddy, CBCT 3D penuh & PDF end-to-end | **NOT TESTED** | Docker Engine & domain staging Linux tidak tersedia di mesin Windows lokal; wajib dijalankan di host staging Linux menggunakan `docs/production/deployment-runbook.md` |
