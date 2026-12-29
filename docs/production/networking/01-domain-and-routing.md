# DSR-01 — Domain and Network Routing Architecture (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 07 (`DSR-01`)  
**Sumber Route Aktual:** `crates/xcore-server/src/lib.rs`  
**Tanggal:** 2026-12-29

---

## 1. Pilihan Arsitektur Origin: **OPTION A — Single Origin (Direkomendasikan)**

| Aspek | Option A — Single Origin (`https://xcore.example.edu/`) | Option B — Separate Origins (`app.` + `api.`) |
|---|---|---|
| **Kompatibilitas `Dockerfile` (`FRONTEND_DIST_DIR`)** | **100% native** (`VITE_API_BASE_URL=""`, `VITE_WS_BASE_URL=""`) | Membutuhkan konfigurasi CORS/WS lintas-origin tambahan |
| **Risiko SPA Fallback Salah Rute** | **0%** — semua prefix imaging diteruskan ke `xcore-server:8080` yang sudah memisahkan route secara eksplisit sebelum `ServeDir` SPA fallback | Tinggi jika proxy memisahkan static SPA vs API tanpa daftar lengkap seluruh prefix imaging |
| **Overhead CORS Preflight** | Minimal (same-origin) | Extra `OPTIONS` preflight pada setiap request terautentikasi |
| **Keamanan Cookie/Token & Embed** | Sederhana, `ALLOWED_ORIGINS=https://xcore.example.edu` | Lebih kompleks |

**Keputusan:** Gunakan **Option A — Single Origin** dengan pemisahan subdomain lingkungan:
- Produksi: `https://xcore.example.edu` (A / AAAA record ke IPv4/IPv6 publik VPS produksi)
- Staging terisolasi: `https://staging-xcore.example.edu` (VPS/host terpisah, DB terpisah, storage terpisah)

---

## 2. Daftar Lengkap Prefix Route Backend (`crates/xcore-server/src/lib.rs`)

Seluruh prefix berikut ditangani langsung oleh `xcore-server:8080` (tidak pernah jatuh ke SPA fallback):
- REST API: `/api/v1/*` (termasuk `/api/v1/health`, `/api/v1/health/live`, `/api/v1/health/ready`, `/api/v1/x-core/*`, `/api/v1/admin/*`, `/api/v1/auth/*`, `/api/v1/patients/*`, `/api/v1/webhooks/*`)
- WebSocket: `/ws/conversion-status`
- AI Copilot Proxy: `/copilot/*`
- Imaging Routes (di luar `/api/`): `/stream/*`, `/preview/*`, `/density-histogram/*`, `/instances/*`, `/sr/*`, `/gallery/*`, `/metadata/*`, `/volume/*`, `/image/*`, `/thumbnail/*`, `/thumb/*`
- Frontend SPA Fallback: seluruh route UI lainnya (`/`, `/login`, `/x-core/*`, `/admin/*`, `/student-approvals`, `/share/*`) disajikan oleh `ServeDir` → `index.html`.

---

## 3. Topologi Jaringan & Tata Kelola DNS

- **Port Publik yang Dibuka di Firewall Host:** HANYA `80/tcp` (redirect HTTPS + ACME HTTP-01) dan `443/tcp` (HTTPS/WSS) pada reverse proxy, plus SSH terbatas (key-only).
- **Port Internal (DILARANG dibuka ke publik):** `xcore:8080` dan `postgres:5432` hanya berada di Docker network `xcore_internal` (`internal: true`).
- **Tata Kelola Domain:** Aktifkan MFA pada akun registrar, auto-renewal domain, registrar transfer lock, dan DNSSEC bila didukung registrar.
