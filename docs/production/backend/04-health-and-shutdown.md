# BPH-04 — Health Checks and Graceful Shutdown (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 03 (`BPH-04`)  
**Modul:** `crates/xcore-server/src/lib.rs`, `crates/xcore-server/src/main.rs`  
**Tanggal:** 2026-12-29

---

## 1. Endpoint Kesehatan Layanan

| Endpoint | Tujuan | Biaya Resource | Respons |
|---|---|---|---|
| `GET /api/v1/health` | Status kompatibel lama | 1 query `SELECT 1` | Selalu `200 OK` dengan status DB (`connected`/`disconnected`/`unconfigured`) |
| `GET /api/v1/health/live` | **Liveness probe** (Docker/orchestrator) | 0 DB, 0 disk | `200 OK` selama proses hidup; `503` saat shutdown dimulai |
| `GET /api/v1/health/ready` | **Readiness probe** (reverse proxy/load balancer) | `SELECT 1` (timeout `2s`) + `exists()` tanpa disk write | `200 OK` jika DB `connected` & storage `accessible`; `503` saat unready atau draining |

Tidak ada secret, path internal, identitas pasien, atau detail koneksi database yang diekspos pada ketiga endpoint di atas.

---

## 2. Siklus Graceful Shutdown

1. Menerima `Ctrl+C` atau `SIGTERM` (Unix).
2. Menandai `AppState::mark_shutting_down()` sehingga `/api/v1/health/live` dan `/api/v1/health/ready` segera mengembalikan `503`.
3. Mengirim sinyal ke `webhooks::spawn_webhook_dispatcher` melalui `tokio::sync::watch`.
4. `axum::serve` menyelesaikan in-flight requests yang masih berjalan.
5. Menunggu `webhook_worker` dengan batas waktu maksimum **10 detik** (`tokio::time::timeout`).
6. Menutup pool SQLx secara bersih (`pool.close().await`).
