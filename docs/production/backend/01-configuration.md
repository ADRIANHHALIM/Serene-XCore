# BPH-01 — Production Configuration Validation (`Serene-XCore`)

**Program:** Production Readiness Engineering Program (PRP) — Phase 03 (`BPH-01`)  
**Modul:** `crates/xcore-server/src/config.rs`, `crates/xcore-server/src/main.rs`, `.env.production.example`  
**Tanggal:** 2026-12-29

---

## 1. Inventaris Variabel Lingkungan Aktual

| Variabel | Wajib di Produksi | Default (Dev) | Validasi di `XCORE_ENV=production` |
|---|---|---|---|
| `XCORE_ENV` / `APP_ENV` | Ya (`production`) | `development` | Memisahkan mode `development`, `test`, `staging`, `production` |
| `PORT` | Ya | `8080` | Harus `1..=65535` |
| `DATABASE_URL` | **Ya** | `None` (degraded di dev) | Wajib `postgres://` atau `postgresql://`, tolak `xcore_dev_password`, gagal startup bila DB tidak dapat dihubungi |
| `STORAGE_ROOT` | **Ya** | `./uploads` | Wajib dapat dibuat & ditulis (`validate_storage_writable`) |
| `JWT_SECRET` | **Ya** | `xcore-dev-secret-change-in-production` | Wajib ≥ 32 karakter dan bukan secret default/placeholder |
| `ALLOWED_ORIGINS` | **Ya** | `http://localhost:5174,...` | Wajib ≥ 1 origin eksplisit `https://`, tolak `*` dan loopback |
| `EMBED_FRAME_ANCESTORS` | Opsional | `'self'` | Tolak wildcard `*` |
| `FRONTEND_DIST_DIR` | Disarankan | `None` | Lokasi bundle SPA statis |
| `VOLUME_CACHE_MAX_MB` | Opsional | `8192` | Batas LRU cache turunan `.vti`/`.raw` (MiB) |
| `ADMIN_BOOTSTRAP_*` | Opsional | `None` | Jika password diisi, wajib ≥ 12 karakter dan bukan password default |
| `WEBHOOK_ALLOW_PRIVATE_URLS` | Harus `false` | `false` | Ditolak jika `true` di mode `production` |
| `AI_TELEMETRY_SECRET` / `XCORE_AGENT_URL` | Opsional | `None` | `AI_TELEMETRY_SECRET` selalu di-redact pada `Debug` |
| `RUST_LOG` | Opsional | `info,xcore_server=debug,tower_http=debug` | Disarankan `info,xcore_server=info,tower_http=warn` di produksi |

---

## 2. Pengamanan yang Diterapkan

1. **Redaksi Secret di `Debug` (`config.rs`)**: `ServerConfig` mengimplementasikan `fmt::Debug` kustom yang menyamarkan `database_url`, `jwt_secret`, `admin_bootstrap_password`, dan `ai_telemetry_secret` sebagai `"[REDACTED]"`.
2. **Fail-Fast di Mode Produksi (`main.rs`)**: Saat `XCORE_ENV=production`, konfigurasi tidak valid, `STORAGE_ROOT` tidak writable, atau PostgreSQL tidak tersedia langsung menghentikan startup dengan exit code `1` (tidak jatuh diam-diam ke mode degraded).
3. **Kenyamanan Dev Tetap Utuh**: Di luar `XCORE_ENV=production`, default pengembangan lokal tetap berjalan tanpa perubahan.
4. **Template Produksi Aman**: Ditambahkan `.env.production.example` dengan placeholder tanpa secret nyata.
