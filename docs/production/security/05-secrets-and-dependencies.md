# SAC-05 — Secrets and Dependency Hygiene (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 05 (`SAC-05`)  
**Artefak:** `.gitignore`, `.dockerignore`, `.env.production.example`, `Cargo.lock`, `frontend/package-lock.json`  
**Tanggal:** 2026-12-29

---

## 1. Higiene Secret & Artefak Sensitif

- **`.gitignore` & `.dockerignore` diperkuat:** Menolak `.env.*` (kecuali template `.env.example` dan `.env.production.example`), `*.pem`, `*.key`, `*.p12`, `*.dump`, dan `*.sql.gz` agar credential, kunci privat TLS, dan dump database tidak pernah masuk ke Git atau build context Docker.
- **Template sanitasi:** `.env.production.example` hanya berisi placeholder; seluruh credential produksi wajib disuntikkan di luar repositori (mis. `/etc/serene-xcore/prod.env` dengan izin `chmod 600` milik root/operator).
- **Redaksi runtime:** `ServerConfig::fmt::Debug` (`BPH-01`) dan `ApiError::into_response` (`BPH-03`) mencegah kebocoran secret maupun path internal ke log/respons.

---

## 2. Status Lockfile & Pemeliharaan Dependensi

- **Rust (`Cargo.lock`):** Terkunci dan deterministik; seluruh 39 unit test workspace lulus pada Rust stable lokal. `cargo audit` tidak terpasang secara lokal (`NOT TESTED`) — rekomendasikan menjalankan `cargo audit` pada pipeline CI Linux secara berkala.
- **Frontend (`frontend/package-lock.json`):** Terkunci untuk `npm ci --no-audit --no-fund` di `Dockerfile`; `vite build` produksi lulus bersih. Tidak dilakukan major upgrade spekulatif yang berisiko merusak VTK.js atau DICOM/Zstd.
