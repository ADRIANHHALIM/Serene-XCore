# DSR-02 — Reverse Proxy and TLS Configuration (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 07 (`DSR-02`)  
**Artefak:** `deploy/Caddyfile`, `deploy/docker-compose.prod.yml`  
**Tanggal:** 2026-12-29

---

## 1. Pemilihan Reverse Proxy: **Caddy 2** vs Nginx

| Kriteria | **Caddy 2 (Dipilih)** | Nginx + Certbot |
|---|---|---|
| Otomatisasi TLS 1.2/1.3 & renewal | Native bawaan (tanpa cron Certbot terpisah) | Butuh Certbot + hook reload |
| Streaming upload/download CBCT 512 MiB | `flush_interval -1` tanpa duplikasi disk proxy | Membutuhkan tuning `proxy_request_buffering off` manual |
| WebSocket `/ws/conversion-status` | Native otomatis | Butuh blok `Upgrade`/`Connection` eksplisit |
| Footprint RAM | ~25–50 MiB | ~20–40 MiB |
| Kompleksitas pemeliharaan | Sangat rendah (`deploy/Caddyfile` < 50 baris) | Sedang |

---

## 2. Pengamanan Konfigurasi Proxy (`deploy/Caddyfile`)

1. **Batas Body Selaras Backend:** `max_size 520MB` (selaras dengan `DefaultBodyLimit::max(512 MiB)` + overhead multipart).
2. **Streaming Tanpa Timeout Pendek:** `flush_interval -1`, `read_timeout 0`, `write_timeout 0` agar upload/download CBCT besar dan WebSocket tidak terputus paksa.
3. **Redaksi Log Proxy:** Filter log Caddy otomatis menghapus header `Authorization` & `Cookie` serta mengganti query string URI (`?share_token=`, `?token=`) menjadi `REDACTED`.
4. **Tanpa Duplikasi Header Keamanan:** Header `Content-Security-Policy`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, dan `Cache-Control` tetap otoritatif dari `xcore-server`.
5. **HSTS Terkendali:** Dikomentari secara default dan baru diaktifkan setelah sertifikat HTTPS produksi terverifikasi dan disetujui operator.
6. **Isolasi Jaringan:** Hanya `caddy` yang membuka port `80`/`443`; `xcore:8080` dan `postgres:5432` tetap terisolasi di `xcore_internal` (`internal: true`).
