# BPH-05 — Production Docker Runtime (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 03 (`BPH-05`)  
**Artefak:** `Dockerfile`, `deploy/docker-compose.prod.yml`  
**Tanggal:** 2026-12-29

---

## 1. Audit Runtime Container

| Aspek | Status | Detail Implementasi |
|---|---|---|
| Multi-stage build | **PASS** | `node:20-alpine` (frontend) → `rust:1-bookworm` (release binary) → `debian:bookworm-slim` (runtime minimal) |
| Non-root execution | **PASS** | User `xcore` (`/usr/sbin/nologin`), kepemilikan `/app` dan `/data` |
| Signal forwarding (`SIGTERM`) | **PASS** | Exec-form `ENTRYPOINT ["/app/xcore-server"]` langsung menjadi PID 1; `stop_grace_period: 30s` |
| Read-only root filesystem | **CONFIGURED** | `read_only: true`, `no-new-privileges:true`, mount tulis eksplisit hanya `/data/uploads`, `/data/tmp`, dan `tmpfs /tmp` |
| Isolasi jaringan DB | **CONFIGURED** | `postgres` hanya terhubung ke `xcore_internal` (`internal: true`), tanpa ekspos port host |
| Healthcheck | **UPDATED** | Menggunakan `/api/v1/health/ready` (`interval: 30s`, `timeout: 5s`, `start-period: 15s`) |
| Log rotation | **CONFIGURED** | `json-file` dengan `max-size` & `max-file` terbatas |
| Kompatibilitas local dev | **PRESERVED** | `docker-compose.yml` lokal tidak diubah |

---

## 2. Status Verifikasi Runtime

- **Docker Build / Image Size / Container Restart Persistence:** **NOT TESTED** pada mesin Windows lokal ini karena Docker Engine tidak terpasang.
- Perintah verifikasi wajib pada host staging Linux:
  ```bash
  docker compose -f deploy/docker-compose.prod.yml config
  docker compose -f deploy/docker-compose.prod.yml build
  docker compose -f deploy/docker-compose.prod.yml up -d
  ```
